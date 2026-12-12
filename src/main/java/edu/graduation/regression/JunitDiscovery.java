package edu.graduation.regression;

import com.github.javaparser.JavaParser;
import com.github.javaparser.ParserConfiguration;
import com.github.javaparser.ast.CompilationUnit;
import com.github.javaparser.ast.expr.MethodCallExpr;
import com.github.javaparser.ast.expr.MethodReferenceExpr;
import java.io.IOException;
import java.util.HashSet;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.HexFormat;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.nio.charset.StandardCharsets;
import org.eclipse.jgit.revwalk.RevCommit;

final class JunitDiscovery {
    record Candidate(String test, String path, int line, String framework, String methodHash, String unitHash,
                     String contextHash, List<TestTargets.Hint> targets) {}
    record Result(String sha, List<Candidate> methods, List<String> warnings,
                  java.util.Map<String, TestDependencies.Source> sources) {}
    private static final Set<String> TESTS = Set.of("org.junit.Test", "org.junit.jupiter.api.Test");

    private static String digest(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    // Retain helpers, lifecycle code and any test referenced by name anywhere in this file.
    // Only ordinary, unreferenced test bodies are independent for this syntactic check.
    private static String contextHash(CompilationUnit unit) {
        var referenced = new HashSet<String>();
        unit.findAll(MethodCallExpr.class).forEach(call -> referenced.add(call.getNameAsString()));
        unit.findAll(MethodReferenceExpr.class).forEach(ref -> referenced.add(ref.getIdentifier()));
        var shared = unit.clone();
        for (var type : shared.getTypes()) {
            if (!type.isClassOrInterfaceDeclaration()) continue;
            var owner = type.asClassOrInterfaceDeclaration();
            if (owner.isInterface() || owner.isAbstract() || !owner.getAnnotations().isEmpty()
                    || !owner.getExtendedTypes().isEmpty() || !owner.getImplementedTypes().isEmpty()) continue;
            for (var method : owner.getMethods()) {
                if (method.getAnnotations().size() != 1 || !method.getParameters().isEmpty()
                        || !method.getType().isVoidType() || method.isStatic() || method.isPrivate()
                        || method.isAbstract() || referenced.contains(method.getNameAsString())) continue;
                var annotation = method.getAnnotation(0);
                if (!annotation.isMarkerAnnotationExpr() || !TESTS.contains(resolve(unit, annotation.getNameAsString()))) {
                    continue;
                }
                method.getBody().ifPresent(body -> body.getStatements().clear());
            }
        }
        return digest(shared.toString());
    }

    static Result read(GitVersions git, RevCommit commit, JavaSnapshot production) throws IOException {
        var parser = new JavaParser(new ParserConfiguration().setAttributeComments(false).setLanguageLevel(ParserConfiguration.LanguageLevel.JAVA_21));
        var warnings = new ArrayList<String>();
        var methods = new ArrayList<Candidate>();
        var dependencies = new TestDependencies();
        var units = new java.util.LinkedHashMap<String, CompilationUnit>();
        var helpers = new java.util.HashMap<String, TestTargets.Owner>();
        var contexts = new java.util.HashMap<String, TestTargets>();
        git.visitTests(commit, warnings, (path, source) -> {
            var parsed = parser.parse(source);
            if (!parsed.isSuccessful()) {
                warnings.add("Cannot parse test source: " + path);
                return;
            }
            var unit = parsed.getResult().orElseThrow();
            units.put(path, unit);
            contexts.put(path, new TestTargets(path, unit, production, helpers));
        });
        units.forEach((path, unit) -> {
            var unitHash = digest(unit.toString());
            dependencies.add(path, unit, unitHash);
            var context = contextHash(unit);
            var targets = contexts.get(path);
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
                            vintage ? "JUnit 4" : "JUnit Jupiter", digest(method.toString()), unitHash, context, targets.find(owner, method)));
                }
            }
        });
        return new Result(commit.name(), methods, warnings, dependencies.graph());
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
