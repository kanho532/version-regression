package edu.graduation.regression;

import com.github.javaparser.JavaParser;
import com.github.javaparser.ParserConfiguration;
import com.github.javaparser.ast.CompilationUnit;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.eclipse.jgit.revwalk.RevCommit;

final class JunitDiscovery {
    record Candidate(String test, String path, int line, String framework) {}
    record Result(String sha, List<Candidate> methods, List<String> warnings) {}
    private static final Set<String> TESTS = Set.of("org.junit.Test", "org.junit.jupiter.api.Test");

    static Result read(GitVersions git, RevCommit commit) throws IOException {
        var parser = new JavaParser(new ParserConfiguration().setLanguageLevel(ParserConfiguration.LanguageLevel.JAVA_21));
        var warnings = new ArrayList<String>();
        var methods = new ArrayList<Candidate>();
        git.visitTests(commit, warnings, (path, source) -> {
            var parsed = parser.parse(source);
            if (!parsed.isSuccessful()) {
                warnings.add("Cannot parse test source: " + path);
                return;
            }
            var unit = parsed.getResult().orElseThrow();
            for (var type : unit.getTypes()) {
                if (!type.isClassOrInterfaceDeclaration()) continue;
                var owner = type.asClassOrInterfaceDeclaration();
                if (owner.isInterface() || owner.isAbstract() || owner.isAnnotationPresent("Disabled")
                        || owner.isAnnotationPresent("Ignore")) continue;
                for (var method : owner.getMethods()) {
                    var annotation = method.getAnnotations().stream()
                            .map(a -> resolve(unit, a.getNameAsString())).filter(TESTS::contains).findFirst();
                    if (annotation.isEmpty() || method.isStatic() || method.isPrivate() || method.isAbstract()
                            || !method.getType().isVoidType() || !method.getParameters().isEmpty()
                            || method.isAnnotationPresent("Disabled") || method.isAnnotationPresent("Ignore")) continue;
                    boolean vintage = annotation.get().equals("org.junit.Test");
                    if (vintage && (!owner.isPublic() || !method.isPublic())) continue;
                    var test = owner.getFullyQualifiedName().orElseThrow() + "#" + method.getNameAsString();
                    if (!test.matches("[A-Za-z_][A-Za-z0-9_]*(\\.[A-Za-z_][A-Za-z0-9_]*)*#[A-Za-z_][A-Za-z0-9_]*")
                            || owner.getMethodsByName(method.getNameAsString()).size() != 1) {
                        warnings.add("Unsupported Maven selector: " + test);
                        continue;
                    }
                    methods.add(new Candidate(test, path, method.getName().getBegin().orElseThrow().line,
                            vintage ? "JUnit 4" : "JUnit Jupiter"));
                }
            }
        });
        return new Result(commit.name(), methods, warnings);
    }

    private static String resolve(CompilationUnit unit, String name) {
        if (!name.equals("Test")) return name;
        var imports = unit.getImports().stream().filter(i -> !i.isStatic()).toList();
        for (var entry : imports) {
            if (!entry.isAsterisk() && entry.getNameAsString().endsWith(".Test")) return entry.getNameAsString();
        }
        var stars = imports.stream().filter(i -> i.isAsterisk()).map(i -> i.getNameAsString() + ".Test")
                .filter(TESTS::contains).toList();
        return stars.size() == 1 ? stars.getFirst() : "";
    }
}
