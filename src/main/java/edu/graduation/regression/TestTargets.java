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
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class TestTargets {
    record Hint(String type, String path, int declarationLine, int testLine, String kind) {}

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

    private void add(Map<String, Hint> hints, String name, Node site, String kind) {
        var type = production.get(name);
        if (type == null || site.getBegin().isEmpty()) return;
        hints.putIfAbsent(name, new Hint(name, type.path(), type.startLine(), site.getBegin().get().line, kind));
    }

    List<Hint> find(ClassOrInterfaceDeclaration owner, MethodDeclaration method) {
        var hints = new LinkedHashMap<String, Hint>();
        var fields = new HashMap<String, VariableDeclarator>();
        owner.getFields().forEach(f -> f.getVariables().forEach(v -> fields.put(v.getNameAsString(), v)));
        var locals = new HashSet<String>();
        method.findAll(VariableDeclarator.class).forEach(v -> locals.add(v.getNameAsString()));
        method.findAll(ClassOrInterfaceType.class).forEach(t -> add(hints, resolve(t.getNameWithScope()), t, "TYPE"));
        method.findAll(NameExpr.class).forEach(n -> {
            var name = n.getNameAsString();
            if (!locals.contains(name) && fields.containsKey(name)) {
                add(hints, resolve(fields.get(name).getType().asString()), n, "FIELD");
            }
        });
        method.findAll(FieldAccessExpr.class).forEach(f -> {
            if (f.getScope().isThisExpr() && fields.containsKey(f.getNameAsString())) {
                add(hints, resolve(fields.get(f.getNameAsString()).getType().asString()), f, "FIELD");
            }
        });
        method.findAll(MethodCallExpr.class).forEach(call -> {
            if (call.getScope().isEmpty()) {
                add(hints, staticMethods.getOrDefault(call.getNameAsString(), ""), call, "STATIC_IMPORT");
            } else {
                var scope = call.getScope().get();
                var name = scope.toString();
                if ((scope.isNameExpr() || scope.isFieldAccessExpr()) && !locals.contains(name) && !fields.containsKey(name)) {
                    add(hints, resolve(name), call, "CALL_SCOPE");
                }
            }
        });
        return List.copyOf(hints.values());
    }
}
