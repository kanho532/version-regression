package edu.graduation.regression;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.javaparser.JavaParser;
import com.github.javaparser.ParserConfiguration;
import com.github.javaparser.ast.body.MethodDeclaration;
import com.github.javaparser.ast.body.Parameter;
import com.github.javaparser.ast.expr.LambdaExpr;
import com.github.javaparser.ast.expr.MethodCallExpr;
import com.github.javaparser.ast.expr.NormalAnnotationExpr;
import com.github.javaparser.symbolsolver.JavaSymbolSolver;
import com.github.javaparser.symbolsolver.resolution.typesolvers.ReflectionTypeSolver;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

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
                .setSymbolResolver(new JavaSymbolSolver(new ReflectionTypeSolver()))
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
        var byName = new LinkedHashMap<String, List<MethodDeclaration>>();
        for (var method : type.getMethods()) {
            byName.computeIfAbsent(method.getNameAsString(), k -> new java.util.ArrayList<>()).add(method);
        }
        for (var m : tests) {
            if (!m.getType().isVoidType() || m.getBody().isEmpty()) {
                throw new IllegalArgumentException("Test method must be void with a body: " + m.getNameAsString());
            }
            for (var p : m.getParameters()) {
                if (!allowedParameter(p)) {
                    throw new IllegalArgumentException("Unsupported parameter " + p.getTypeAsString()
                            + " in test method " + m.getNameAsString() + " (only @TempDir, TestInfo, TestReporter are allowed)");
                }
            }
            if (!hasAssertion(m, byName, new HashSet<>())) {
                throw new IllegalArgumentException("Expected explicit assertion or verification in " + m.getNameAsString());
            }
        }
        return new Test(unit.getPackageDeclaration().map(p -> p.getNameAsString()).orElse(""), names);
    }

    private static boolean allowedParameter(Parameter p) {
        if (p.isVarArgs()) return false;
        if (p.getAnnotations().stream().anyMatch(a -> a.getNameAsString().matches("(.+\\.)?TempDir"))) {
            return p.getTypeAsString().matches("(java\\.nio\\.file\\.)?Path|(java\\.io\\.)?File");
        }
        return p.getTypeAsString().matches("(org\\.junit\\.jupiter\\.api\\.)?(TestInfo|TestReporter)");
    }

    private static MethodDeclaration helperFor(MethodCallExpr call, List<MethodDeclaration> methods) {
        int count = call.getArguments().size();
        var candidates = methods.stream().filter(m -> m.getParameters().size() == count ||
                (m.getParameters().getLast().map(Parameter::isVarArgs).orElse(false)
                        && count >= m.getParameters().size() - 1)).toList();
        if (candidates.size() == 1) return candidates.getFirst();
        if (candidates.isEmpty()) return null;
        // Project classes may be absent during generation. Never credit an arbitrary overload.
        try {
            return call.resolve().toAst(MethodDeclaration.class).filter(candidates::contains).orElse(null);
        } catch (RuntimeException unresolved) {
            return null;
        }
    }

    private static boolean hasAssertion(MethodDeclaration method, Map<String, List<MethodDeclaration>> byName,
                                        Set<MethodDeclaration> seen) {
        if (!seen.add(method)) return false;
        boolean expectedAnnotation = method.getAnnotations().stream()
                .filter(a -> a instanceof NormalAnnotationExpr && a.getNameAsString().matches("(.+\\.)?Test"))
                .map(NormalAnnotationExpr.class::cast)
                .anyMatch(a -> a.getPairs().stream().anyMatch(pair -> pair.getNameAsString().equals("expected")));
        if (expectedAnnotation) return true;
        for (var call : method.getBody().orElseThrow().findAll(MethodCallExpr.class)) {
            if (call.findAncestor(MethodDeclaration.class).orElse(null) != method
                    || call.findAncestor(LambdaExpr.class).isPresent()) continue;
            var name = call.getNameAsString();
            boolean local = call.getScope().isEmpty() || call.getScope().get().isThisExpr()
                    || call.getScope().get().toString().equals("AgentRegressionTest");
            if (local && byName.containsKey(name)) {
                var helper = helperFor(call, byName.get(name));
                if (helper != null && helper.getBody().isPresent() && hasAssertion(helper, byName, seen)) return true;
            } else if (name.matches("assert\\w+|verify|fail|should")) return true;
        }
        return false;
    }

    public static void main(String[] args) throws Exception {
        var json = new ObjectMapper();
        var input = json.readValue(System.in, Input.class);
        System.out.write(json.writeValueAsBytes(input.code() != null ? check(input.code()) : index(input)));
    }
}
