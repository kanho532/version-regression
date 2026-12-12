package edu.graduation.regression;

import com.github.javaparser.ast.CompilationUnit;
import com.github.javaparser.ast.expr.FieldAccessExpr;
import com.github.javaparser.ast.expr.SimpleName;
import com.github.javaparser.ast.type.ClassOrInterfaceType;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

// Conservative file-level links among test sources only. Production changes are the subject of the test.
final class TestDependencies {
    record Source(String hash, List<String> references) {}

    private final Map<String, Set<String>> declarations = new HashMap<>();
    private final Map<String, Set<String>> candidates = new HashMap<>();
    private final Map<String, String> hashes = new HashMap<>();

    void add(String path, CompilationUnit unit, String hash) {
        hashes.put(path, hash);
        var prefix = unit.getPackageDeclaration().map(p -> p.getNameAsString() + ".").orElse("");
        for (var type : unit.getTypes()) {
            declarations.computeIfAbsent(prefix + type.getNameAsString(), key -> new TreeSet<>()).add(path);
        }
        var names = new TreeSet<String>();
        var prefixes = new TreeSet<String>();
        prefixes.add(prefix);
        for (var entry : unit.getImports()) {
            if (entry.isAsterisk() && !entry.isStatic()) prefixes.add(entry.getNameAsString() + ".");
            else names.add(entry.getNameAsString());
        }
        unit.findAll(SimpleName.class).forEach(n -> prefixes.forEach(p -> names.add(p + n.asString())));
        unit.findAll(ClassOrInterfaceType.class).forEach(t -> names.add(t.getNameWithScope()));
        unit.findAll(FieldAccessExpr.class).forEach(f -> {
            if (f.getScope().isNameExpr() || f.getScope().isFieldAccessExpr()) names.add(f.toString());
        });
        candidates.put(path, names);
    }

    Map<String, Source> graph() {
        var sources = new TreeMap<String, Source>();
        candidates.forEach((path, names) -> {
            var references = new TreeSet<String>();
            for (var name : names) {
                // Static imports and nested types may include a member suffix.
                for (var key = name; !key.isEmpty();) {
                    var paths = declarations.get(key);
                    if (paths != null) {
                        references.addAll(paths);
                        break;
                    }
                    int dot = key.lastIndexOf('.');
                    if (dot < 0) break;
                    key = key.substring(0, dot);
                }
            }
            references.remove(path);
            sources.put(path, new Source(hashes.get(path), List.copyOf(references)));
        });
        return sources;
    }
}
