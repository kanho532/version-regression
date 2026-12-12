package edu.graduation.regression;

import com.github.javaparser.ast.CompilationUnit;
import com.github.javaparser.ast.Node;
import com.github.javaparser.ast.body.ClassOrInterfaceDeclaration;
import com.github.javaparser.ast.body.MethodDeclaration;
import com.github.javaparser.ast.body.VariableDeclarator;
import com.github.javaparser.ast.expr.FieldAccessExpr;
import com.github.javaparser.ast.expr.MethodCallExpr;
import com.github.javaparser.ast.expr.NameExpr;
import com.github.javaparser.ast.type.ClassOrInterfaceType;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class TestTargets {
    record Hop(String caller, String callee, int line, String callerPath, String calleePath, String calleeType) {}
    record Owner(TestTargets context, ClassOrInterfaceDeclaration type) {}
    record Hint(String type, String path, int declarationLine, int testLine, String kind, List<Hop> via) {}
    private record Visit(Owner owner, MethodDeclaration method, List<Hop> via) {}

    private final String path;
    private final Map<String, Owner> helpers;

    private final Map<String, JavaSnapshot.JavaType> production;
    private final String prefix;
    private final Map<String, String> imports = new HashMap<>();
    private final Set<String> stars = new HashSet<>();
    private final Map<String, String> staticMethods = new HashMap<>();

    TestTargets(String path, CompilationUnit unit, JavaSnapshot snapshot, Map<String, Owner> helpers) {
        this.path = path;
        this.helpers = helpers;
        for (var declaration : unit.getTypes()) {
            if (declaration.isClassOrInterfaceDeclaration()) {
                var type = declaration.asClassOrInterfaceDeclaration();
                var name = type.getFullyQualifiedName().orElseThrow();
                helpers.put(name, helpers.containsKey(name) ? null : new Owner(this, type));
            }
        }
        production = snapshot.types();
        prefix = unit.getPackageDeclaration().map(p -> p.getNameAsString() + ".").orElse("");
        for (var entry : unit.getImports()) {
            var name = entry.getNameAsString();
            if (entry.isStatic()) {
                int dot = name.lastIndexOf('.');
                if (!entry.isAsterisk() && dot > 0) {
                    var owner = name.substring(0, dot);
                    staticMethods.merge(name.substring(dot + 1), owner, (a, b) -> a.equals(b) ? a : "");
                }
            } else if (entry.isAsterisk()) {
                stars.add(name + ".");
            } else {
                imports.put(entry.getName().getIdentifier(), name);
            }
        }
    }

    private boolean known(String name) {
        return production.containsKey(name) || helpers.containsKey(name);
    }

    private String resolve(String name) {
        if (name.contains(".")) return name;
        if (imports.containsKey(name)) return imports.get(name);
        if (known(prefix + name)) return prefix + name;
        var matches = stars.stream().map(p -> p + name).filter(this::known).toList();
        return matches.size() == 1 ? matches.getFirst() : "";
    }

    private void add(Map<String, Hint> hints, String name, Node site, String kind, List<Hop> via) {
        var type = production.get(name);
        if (type == null || site.getBegin().isEmpty()) return;
        hints.putIfAbsent(name, new Hint(name, type.path(), type.startLine(), site.getBegin().get().line, kind, via));
    }

    List<Hint> find(ClassOrInterfaceDeclaration owner, MethodDeclaration method) {
        var hints = new LinkedHashMap<String, Hint>();
        var pending = new ArrayDeque<Visit>();
        var visited = Collections.newSetFromMap(new IdentityHashMap<MethodDeclaration, Boolean>());
        pending.add(new Visit(new Owner(this, owner), method, List.of()));
        visited.add(method);
        while (!pending.isEmpty()) {
            var visit = pending.removeFirst();
            visit.owner().context().collect(visit, hints, pending, visited);
        }
        return List.copyOf(hints.values());
    }

    private void collect(Visit visit,
                         Map<String, Hint> hints, ArrayDeque<Visit> pending, Set<MethodDeclaration> visited) {
        var owner = visit.owner().type();
        var fields = new HashMap<String, VariableDeclarator>();
        owner.getFields().forEach(f -> f.getVariables().forEach(v -> fields.put(v.getNameAsString(), v)));
        var method = visit.method();
        var via = visit.via();
        method.findAll(ClassOrInterfaceType.class).forEach(t -> add(hints, resolve(t.getNameWithScope()), t, "TYPE", via));
        method.findAll(NameExpr.class).forEach(n -> {
            var name = n.getNameAsString();
            if (fields.containsKey(name) && LocalReceiver.lookup(n).isEmpty()) {
                add(hints, resolve(fields.get(name).getType().asString()), n, "FIELD", via);
            }
        });
        method.findAll(FieldAccessExpr.class).forEach(f -> {
            if (f.getScope().isThisExpr() && fields.containsKey(f.getNameAsString())) {
                add(hints, resolve(fields.get(f.getNameAsString()).getType().asString()), f, "FIELD", via);
            }
        });
        method.findAll(MethodCallExpr.class).forEach(call -> {
            if (call.findAncestor(MethodDeclaration.class).orElse(null) != method) return;
            var name = call.getNameAsString();
            var scope = call.getScope().orElse(null);
            Owner destination = null;
            boolean staticOnly = false;
            if (scope == null || scope.isThisExpr()) {
                destination = visit.owner();
                if (scope == null && owner.getMethodsByName(name).isEmpty()) {
                    destination = helpers.get(staticMethods.get(name));
                    staticOnly = true;
                }
            } else if (scope.isObjectCreationExpr()) {
                destination = helpers.get(resolve(scope.asObjectCreationExpr().getType().getNameWithScope()));
            } else if (scope.isNameExpr() || scope.isFieldAccessExpr()) {
                var receiver = scope.toString();
                boolean explicit = scope.isFieldAccessExpr() && scope.asFieldAccessExpr().getScope().isThisExpr();
                var field = explicit ? scope.asFieldAccessExpr().getNameAsString() : receiver;
                var local = scope.isNameExpr() ? LocalReceiver.lookup(scope.asNameExpr()) : java.util.Optional.<String>empty();
                if (local.isPresent()) {
                    if (local.get().isEmpty()) return;
                    destination = helpers.get(resolve(local.get()));
                    if (destination == null) return;
                } else if (fields.containsKey(field)) {
                    var type = fields.get(field).getType();
                    if (type.isClassOrInterfaceType()) {
                        destination = helpers.get(resolve(type.asClassOrInterfaceType().getNameWithScope()));
                    }
                } else if (!explicit) {
                    destination = helpers.get(resolve(receiver));
                    staticOnly = true;
                }
            }
            if (destination != null) {
                var matches = destination.type().getMethodsByName(name).stream()
                        .filter(m -> m.getParameters().size() == call.getArguments().size()
                                || !m.getParameters().isEmpty() && m.getParameters().getLast().orElseThrow().isVarArgs()
                                && call.getArguments().size() >= m.getParameters().size() - 1)
                        .toList();
                if (matches.size() == 1) {
                    var callee = matches.getFirst();
                    if ((!staticOnly || callee.isStatic()) && callee.getBody().isPresent() && visited.add(callee)) {
                        var next = new ArrayList<>(via);
                        next.add(new Hop(method.getNameAsString(), name, call.getName().getBegin().orElseThrow().line,
                                path, destination.context().path, destination.type().getFullyQualifiedName().orElseThrow()));
                        pending.addLast(new Visit(destination, callee, List.copyOf(next)));
                    }
                }
                return;
            }
            if (call.getScope().isEmpty()) {
                add(hints, staticMethods.getOrDefault(call.getNameAsString(), ""), call, "STATIC_IMPORT", via);
            } else {
                var receiver = scope.toString();
                if ((scope.isNameExpr() || scope.isFieldAccessExpr()) && !fields.containsKey(receiver)) {
                    add(hints, resolve(receiver), call, "CALL_SCOPE", via);
                }
            }
        });
    }
}
