package edu.graduation.regression;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.javaparser.JavaParser;
import com.github.javaparser.ParserConfiguration;
import com.github.javaparser.ast.body.MethodDeclaration;
import com.github.javaparser.ast.expr.MethodCallExpr;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Single-commit graph. An issue reproduction never needs a second revision. */
public final class AgentIndex {
    record Input(String repo, String module, String sha, String code) {}
    record Type(String path, Map<String, JavaSnapshot.Location> methods) {}
    record Test(String packageName, List<String> names) {}

    private static Object index(Input input) throws Exception {
        try (var git = new GitVersions(Path.of(input.repo()), input.module())) {
            var snapshot = JavaSnapshot.read(git, git.resolve(input.sha()));
            var types = new LinkedHashMap<String, Type>();
            snapshot.types().forEach((name, type) -> {
                var methods = new LinkedHashMap<String, JavaSnapshot.Location>();
                type.methods().forEach((signature, m) -> methods.put(signature, m.location()));
                types.put(name, new Type(type.path(), methods));
            });
            return Map.of("types", types, "edges", snapshot.edges(), "calls", snapshot.methodCalls(),
                    "unresolved", snapshot.diagnostics().size());
        }
    }

    // This checks the shape of the test, not the safety of executing third-party Java.
    private static Test check(String code) {
        var parser = new JavaParser(new ParserConfiguration()
                .setLanguageLevel(ParserConfiguration.LanguageLevel.BLEEDING_EDGE));
        var parsed = parser.parse(code);
        if (!parsed.isSuccessful()) throw new IllegalArgumentException("Invalid Java: " + parsed.getProblems().getFirst().getMessage());
        var unit = parsed.getResult().orElseThrow();
        var type = unit.getClassByName("AgentRegressionTest").orElseThrow(
                () -> new IllegalArgumentException("Expected class AgentRegressionTest"));
        if (unit.getTypes().size() != 1 || type.isAbstract() || type.isInterface() || unit.getModule().isPresent())
            throw new IllegalArgumentException("Expected one concrete test class");
        if (unit.findAll(com.github.javaparser.ast.expr.AnnotationExpr.class).stream()
                .anyMatch(a -> a.getNameAsString().matches("(.+\\.)?(Ignore|Disabled|DisabledOn.*|EnabledOn.*|TestFactory|RepeatedTest|ParameterizedTest|Nested)")))
            throw new IllegalArgumentException("Use ordinary, enabled JUnit tests");
        var tests = type.getMethods().stream().filter(m -> m.getAnnotations().stream()
                .anyMatch(a -> a.getNameAsString().matches("(.+\\.)?Test"))).toList();
        var names = tests.stream().map(MethodDeclaration::getNameAsString).toList();
        if (tests.isEmpty() || tests.size() > 20 || names.stream().distinct().count() != tests.size())
            throw new IllegalArgumentException("Expected 1-20 distinct JUnit tests");
        for (var m : tests) {
            if (!m.getParameters().isEmpty() || !m.getType().isVoidType() || m.getBody().isEmpty()
                    || m.findAll(MethodCallExpr.class).stream().noneMatch(c ->
                    c.getNameAsString().matches("assert\\w+|verify|fail|should")))
                throw new IllegalArgumentException("Expected explicit assertion or verification in " + m.getNameAsString());
        }
        return new Test(unit.getPackageDeclaration().map(p -> p.getNameAsString()).orElse(""), names);
    }

    public static void main(String[] args) throws Exception {
        var json = new ObjectMapper();
        var input = json.readValue(System.in, Input.class);
        System.out.write(json.writeValueAsBytes(input.code() != null ? check(input.code()) : index(input)));
    }
}
