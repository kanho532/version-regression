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
    record Hop(String caller, String callee, int line) {}
    record Hint(String type, String path, int declarationLine, int testLine, String kind, List<Hop> via) {}
    private record Visit(MethodDeclaration method, List<Hop> via) {}

    private final Map<String, JavaSnapshot.JavaType> production;
    private final String prefix;
    private final Map<String, String> imports = new HashMap<>();
    private final Set<String> stars = new HashSet<>();
    private final Map<String, String> staticMethods = new HashMap<>();

    TestTargets(CompilationUnit unit, JavaSnapshot snapshot) {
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

    private String resolve(String name) {
        if (name.contains(".")) return name;
        if (imports.containsKey(name)) return imports.get(name);
        if (production.containsKey(prefix + name)) return prefix + name;
        var matches = stars.stream().map(p -> p + name).filter(production::containsKey).toList();
        return matches.size() == 1 ? matches.getFirst() : "";
    }

    private void add(Map<String, Hint> hints, String name, Node site, String kind, List<Hop> via) {
        var type = production.get(name);
        if (type == null || site.getBegin().isEmpty()) return;
        hints.putIfAbsent(name, new Hint(name, type.path(), type.startLine(), site.getBegin().get().line, kind, via));
    }

    List<Hint> find(ClassOrInterfaceDeclaration owner, MethodDeclaration method) {
        var hints = new LinkedHashMap<String, Hint>();
        var fields = new HashMap<String, VariableDeclarator>();
        owner.getFields().forEach(f -> f.getVariables().forEach(v -> fields.put(v.getNameAsString(), v)));
        var pending = new ArrayDeque<Visit>();
        var visited = Collections.newSetFromMap(new IdentityHashMap<MethodDeclaration, Boolean>());
        pending.add(new Visit(method, List.of()));
        visited.add(method);
        while (!pending.isEmpty()) {
            var visit = pending.removeFirst();
            collect(owner, fields, visit, hints, pending, visited);
        }
        return List.copyOf(hints.values());
    }

    private void collect(ClassOrInterfaceDeclaration owner, Map<String, VariableDeclarator> fields, Visit visit,
                         Map<String, Hint> hints, ArrayDeque<Visit> pending, Set<MethodDeclaration> visited) {
        var method = visit.method();
        var via = visit.via();
        var locals = new HashSet<String>();
        method.getParameters().forEach(p -> locals.add(p.getNameAsString()));
        method.findAll(VariableDeclarator.class).forEach(v -> locals.add(v.getNameAsString()));
        method.findAll(ClassOrInterfaceType.class).forEach(t -> add(hints, resolve(t.getNameWithScope()), t, "TYPE", via));
        method.findAll(NameExpr.class).forEach(n -> {
            var name = n.getNameAsString();
            if (!locals.contains(name) && fields.containsKey(name)) {
                add(hints, resolve(fields.get(name).getType().asString()), n, "FIELD", via);
            }
        });
        method.findAll(FieldAccessExpr.class).forEach(f -> {
            if (f.getScope().isThisExpr() && fields.containsKey(f.getNameAsString())) {
                add(hints, resolve(fields.get(f.getNameAsString()).getType().asString()), f, "FIELD", via);
            }
        });
        method.findAll(MethodCallExpr.class).forEach(call -> {
            boolean local = call.getScope().isEmpty() || call.getScope().get().isThisExpr()
                    || call.getScope().get().isNameExpr() && call.getScope().get().toString().equals(owner.getNameAsString());
            if (local && call.findAncestor(MethodDeclaration.class).orElse(null) == method) {
                var matches = owner.getMethodsByName(call.getNameAsString()).stream()
                        .filter(m -> m.getParameters().size() == call.getArguments().size()
                                || !m.getParameters().isEmpty() && m.getParameters().getLast().orElseThrow().isVarArgs()
                                && call.getArguments().size() >= m.getParameters().size() - 1)
                        .toList();
                if (!matches.isEmpty()) {
                    if (matches.size() == 1 && matches.getFirst().getBody().isPresent() && visited.add(matches.getFirst())) {
                        var next = new ArrayList<>(via);
                        next.add(new Hop(method.getNameAsString(), call.getNameAsString(), call.getName().getBegin().orElseThrow().line));
                        pending.addLast(new Visit(matches.getFirst(), List.copyOf(next)));
                    }
                    return;
                }
            }
            if (call.getScope().isEmpty()) {
                add(hints, staticMethods.getOrDefault(call.getNameAsString(), ""), call, "STATIC_IMPORT", via);
            } else {
                var scope = call.getScope().get();
                var name = scope.toString();
                if ((scope.isNameExpr() || scope.isFieldAccessExpr()) && !locals.contains(name) && !fields.containsKey(name)) {
                    add(hints, resolve(name), call, "CALL_SCOPE", via);
                }
            }
        });
    }
}
