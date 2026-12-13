package edu.graduation.regression;

import com.github.javaparser.ast.expr.ClassExpr;
import com.github.javaparser.ast.expr.MethodCallExpr;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

record ResourceChange(String side, String type, String resource, String path, int line) {
    record Read(String type, String resource, String path, int line) {}

    static void collect(List<Read> reads, List<String> diagnostics, MethodCallExpr call, String owner, String prefix,
                        String type, String path, int line) {
        if (!(call.getNameAsString().equals("getResource") || call.getNameAsString().equals("getResourceAsStream"))
                || call.getArguments().size() != 1 || !(owner.equals("java.lang.Class") || owner.equals("java.lang.ClassLoader"))) return;
        var name = ResourceName.evaluate(call.getArgument(0));
        if (name == null) {
            diagnostics.add("Unresolved resource path " + path + ":" + line);
            return;
        }
        if (owner.equals("java.lang.Class")) {
            if (name.startsWith("/")) {
                name = name.substring(1);
            } else if (call.getScope().orElse(null) instanceof ClassExpr literal) {
                var pkg = literal.getType().resolve().asReferenceType().getTypeDeclaration().orElseThrow().getPackageName();
                if (!pkg.isEmpty()) name = pkg.replace('.', '/') + "/" + name;
            } else {
                return;
            }
        }
        if (name.isEmpty() || name.startsWith("/") || name.startsWith("META-INF/services/")) return;
        reads.add(new Read(type, prefix + "src/main/resources/" + name, path, line));
    }

    static void match(List<ResourceChange> output, JavaSnapshot snapshot, List<GitVersions.FileChange> files,
                      String side, Set<String> handled) {
        var changed = new HashSet<String>();
        for (var file : files) changed.add(side.equals("BASE") ? file.oldPath() : file.newPath());
        for (var read : snapshot.resources()) {
            if (changed.contains(read.resource())) {
                handled.add(read.resource());
                output.add(new ResourceChange(side, read.type(), read.resource(), read.path(), read.line()));
            }
        }
    }
}
