package edu.graduation.regression;

import com.github.javaparser.JavaParser;
import com.github.javaparser.ParserConfiguration;
import com.github.javaparser.ast.CompilationUnit;
import com.github.javaparser.ast.Node;
import com.github.javaparser.ast.body.CallableDeclaration;
import com.github.javaparser.ast.body.MethodDeclaration;
import com.github.javaparser.ast.body.CompactConstructorDeclaration;
import com.github.javaparser.ast.body.ConstructorDeclaration;
import com.github.javaparser.ast.body.RecordDeclaration;
import com.github.javaparser.ast.body.ClassOrInterfaceDeclaration;
import com.github.javaparser.ast.nodeTypes.NodeWithImplements;
import com.github.javaparser.ast.nodeTypes.NodeWithExtends;
import com.github.javaparser.ast.AccessSpecifier;
import com.github.javaparser.resolution.declarations.ResolvedMethodDeclaration;
import com.github.javaparser.ast.body.TypeDeclaration;
import com.github.javaparser.ast.expr.MethodCallExpr;
import com.github.javaparser.ast.expr.Expression;
import com.github.javaparser.ast.expr.MethodReferenceExpr;
import com.github.javaparser.ast.expr.TypeExpr;
import com.github.javaparser.ast.type.ClassOrInterfaceType;
import com.github.javaparser.symbolsolver.JavaSymbolSolver;
import com.github.javaparser.symbolsolver.resolution.typesolvers.CombinedTypeSolver;
import com.github.javaparser.symbolsolver.resolution.typesolvers.JavaParserTypeSolver;
import com.github.javaparser.symbolsolver.resolution.typesolvers.ClassLoaderTypeSolver;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.eclipse.jgit.revwalk.RevCommit;

record JavaSnapshot(Map<String, JavaType> types, List<Edge> edges, List<MethodGraph.Call> methodCalls, List<String> diagnostics,
                    Set<String> unavailablePaths, List<ResourceChange.Read> resources) {

    static JavaSnapshot read(GitVersions git, RevCommit commit) throws IOException {
        var sourceRoot = git.prefix + GitVersions.SOURCE_ROOT;
        var root = Files.createTempDirectory("regression-snapshot-");
        try {
            return parse(git, commit, root, sourceRoot);
        } finally {
            try (var paths = Files.walk(root)) {
                for (var path : paths.sorted(Comparator.reverseOrder()).toList()) {
                    Files.delete(path);
                }
            }
        }
    }

    private static JavaSnapshot parse(GitVersions git, RevCommit commit, Path root, String sourceRoot) throws IOException {
        var diagnostics = new ArrayList<String>();
        var unavailablePaths = new HashSet<String>();
        var sources = git.materializeSources(commit, root, diagnostics, unavailablePaths, sourceRoot);
        var configuration = new ParserConfiguration().setLanguageLevel(ParserConfiguration.LanguageLevel.JAVA_21);
        // Include platform modules such as jdk.httpserver without exposing analyzer dependencies.
        var solver = new CombinedTypeSolver(new ClassLoaderTypeSolver(ClassLoader.getPlatformClassLoader()),
                new JavaParserTypeSolver(root, configuration));
        configuration.setSymbolResolver(new JavaSymbolSolver(solver));
        var parser = new JavaParser(configuration);
        var declarations = new LinkedHashMap<String, TypeDeclaration<?>>();
        var types = new LinkedHashMap<String, JavaType>();
        var duplicateNames = new HashSet<String>();
        for (var source : sources) {
            var result = parser.parse(root.resolve(source.substring(sourceRoot.length())));
            if (!result.isSuccessful()) {
                diagnostics.add("Parse failed: " + source + " " + result.getProblems());
                unavailablePaths.add(source);
                continue;
            }
            var unit = result.getResult().orElseThrow();
            unit.walk(node -> {
                if (!(node instanceof TypeDeclaration<?> type)) {
                    return;
                }
                type.getFullyQualifiedName().ifPresent(name -> {
                    if (duplicateNames.contains(name) || types.containsKey(name)) {
                        duplicateNames.add(name);
                        diagnostics.add("Duplicate Java type: " + name + " in " + source);
                        unavailablePaths.add(source);
                        if (types.containsKey(name)) {
                            unavailablePaths.add(types.get(name).path());
                        }
                        types.remove(name);
                        declarations.remove(name);
                        return;
                    }
                    var start = type.getBegin().orElseThrow().line;
                    var end = type.getEnd().orElseThrow().line;
                    types.put(name, describe(type, unit, source, start, end));
                    declarations.put(name, type);
                });
            });
        }

        var edges = new ArrayList<Edge>();
        var parents = new HashMap<String, List<String>>();
        var calls = new ArrayList<Edge>();
        var resources = new ArrayList<ResourceChange.Read>();
        var methodCalls = new ArrayList<MethodGraph.Call>();
        for (var entry : declarations.entrySet()) {
            String from = entry.getKey();
            var declaration = entry.getValue();
            var path = types.get(from).path();
            for (var call : declaration.findAll(MethodCallExpr.class)) {
                if (owner(call) != declaration) {
                    continue;
                }
                int line = call.getBegin().orElseThrow().line;
                try {
                    // JavaParser may also throw on ambiguous overloads and variadic parameter inference.
                    var resolved = call.resolve();
                    recordCall(edges, calls, types, from, resolved, call.getScope().orElse(null), "CALL", path, line);
                    methodCall(methodCalls, types, from, call, resolved, "CALL", path, line);
                    if (call.getNameAsString().startsWith("getResource")) {
                        ResourceChange.collect(resources, diagnostics, call, resolved.declaringType().getQualifiedName(),
                                git.prefix, from, path, line);
                    }
                } catch (RuntimeException e) {
                    diagnostics.add("Unresolved call " + path + ":" + line + " " + call.getNameAsString()
                            + " (" + e.getClass().getSimpleName() + ")");
                }
            }
            var resolvedScopes = java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<Node, Boolean>());
            for (var method : declaration.findAll(MethodReferenceExpr.class)) {
                if (owner(method) != declaration || method.getIdentifier().equals("new")) {
                    continue;
                }
                int line = method.getBegin().orElseThrow().line;
                try {
                    var resolved = method.resolve();
                    recordCall(edges, calls, types, from, resolved, method.getScope(), "METHOD_REFERENCE", path, line);
                    methodCall(methodCalls, types, from, method, resolved, "METHOD_REFERENCE", path, line);
                    // JavaParser can represent a local variable in variable::method as a TypeExpr.
                    if (method.getScope() instanceof TypeExpr scope && scope.getType() instanceof ClassOrInterfaceType t) {
                        resolvedScopes.add(t);
                    }
                } catch (RuntimeException e) {
                    diagnostics.add("Unresolved method reference " + path + ":" + line + " "
                            + method.getIdentifier() + " (" + e.getClass().getSimpleName() + ")");
                }
            }
            for (var reference : declaration.findAll(ClassOrInterfaceType.class)) {
                if (owner(reference) != declaration) {
                    continue;
                }
                int line = reference.getBegin().orElseThrow().line;
                try {
                    var resolved = reference.resolve();
                    if (resolved.isReferenceType()) {
                        var target = resolved.asReferenceType().getQualifiedName();
                        addEdge(edges, types, from, target, "TYPE", path, line);
                        if (types.containsKey(target) && reference.getParentNode().orElse(null) == declaration
                                && ((declaration instanceof NodeWithImplements<?> impl && impl.getImplementedTypes().contains(reference))
                                || (declaration instanceof NodeWithExtends<?> ext && ext.getExtendedTypes().contains(reference)))) {
                            parents.computeIfAbsent(from, key -> new ArrayList<>()).add(target);
                        }
                    }
                } catch (RuntimeException e) {
                    if (resolvedScopes.contains(reference)) {
                        continue;
                    }
                    diagnostics.add("Unresolved type " + path + ":" + line + " " + reference.getNameAsString()
                            + " (" + e.getClass().getSimpleName() + ")");
                }
            }
        }
        addDispatchEdges(edges, calls, declarations, parents);
        return new JavaSnapshot(types, edges.stream().distinct().toList(), methodCalls, diagnostics, unavailablePaths, resources);
    }

    private static void methodCall(List<MethodGraph.Call> calls, Map<String, JavaType> types, String from,
                                   Node site, ResolvedMethodDeclaration resolved, String kind, String path, int line) {
        var target = resolved.declaringType().getQualifiedName();
        if (!types.containsKey(target)) return;
        var callee = resolved.toAst(MethodDeclaration.class).orElse(null);
        if (callee == null) return;
        var parent = site.getParentNode().orElse(null);
        while (parent != null && !(parent instanceof TypeDeclaration<?>)) {
            if (parent instanceof CallableDeclaration<?> caller) {
                var sourceSignature = signature(caller);
                var targetSignature = signature(callee);
                if (types.get(from).methods().containsKey(sourceSignature)
                        && types.get(target).methods().containsKey(targetSignature)) {
                    calls.add(new MethodGraph.Call(new MethodGraph.Id(from, sourceSignature),
                            new MethodGraph.Id(target, targetSignature), kind, path, line));
                }
                return;
            }
            parent = parent.getParentNode().orElse(null);
        }
    }

    private static void recordCall(List<Edge> edges, List<Edge> calls, Map<String, JavaType> types,
                                   String from, ResolvedMethodDeclaration method, Expression scope,
                                   String kind, String path, int line) {
        var owner = method.declaringType();
        var target = owner.getQualifiedName();
        addEdge(edges, types, from, target, kind, path, line);
        if (types.containsKey(target) && owner.isInterface() && !method.isStatic()
                && method.accessSpecifier() != AccessSpecifier.PRIVATE) {
            String receiver = target;
            if (scope != null) {
                try {
                    var resolved = scope.calculateResolvedType();
                    if (resolved.isReferenceType()) {
                        String name = resolved.asReferenceType().getQualifiedName();
                        if (types.containsKey(name)) receiver = name;
                    }
                } catch (RuntimeException ignored) {
                    // Keep the broader declaring interface when the receiver cannot be narrowed.
                }
            }
            calls.add(new Edge(from, receiver, kind, path, line));
        }
    }

    private static void addDispatchEdges(List<Edge> edges, List<Edge> calls,
                                         Map<String, TypeDeclaration<?>> declarations, Map<String, List<String>> parents) {
        if (calls.isEmpty()) return;
        var candidates = new HashMap<String, List<String>>();
        for (var entry : declarations.entrySet()) {
            if (entry.getValue() instanceof ClassOrInterfaceDeclaration type && (type.isInterface() || type.isAbstract())) {
                continue;
            }
            var work = new java.util.ArrayDeque<String>();
            var seen = new HashSet<String>();
            work.add(entry.getKey());
            while (!work.isEmpty()) {
                var current = work.removeFirst();
                if (!seen.add(current)) continue;
                candidates.computeIfAbsent(current, key -> new ArrayList<>()).add(entry.getKey());
                work.addAll(parents.getOrDefault(current, List.of()));
            }
        }
        for (var call : calls) {
            for (var candidate : candidates.getOrDefault(call.to(), List.of())) {
                if (!candidate.equals(call.from())) {
                    edges.add(new Edge(call.from(), candidate, "INTERFACE_DISPATCH", call.path(), call.line(), call.to()));
                }
            }
        }
    }

    private static void addEdge(List<Edge> edges, Map<String, JavaType> types,
                                String from, String to, String kind, String path, int line) {
        if (!from.equals(to) && types.containsKey(to)) {
            edges.add(new Edge(from, to, kind, path, line));
        }
    }

    private static Node owner(Node node) {
        var parent = node.getParentNode();
        while (parent.isPresent()) {
            var current = parent.orElseThrow();
            if (current instanceof TypeDeclaration<?>) {
                return current;
            }
            parent = current.getParentNode();
        }
        return null;
    }

    private static JavaType describe(TypeDeclaration<?> declaration, CompilationUnit unit,
                                     String path, int start, int end) {
        var copy = declaration.clone();
        copy.getMembers().removeIf(member -> member instanceof TypeDeclaration<?>);
        copy.getAllContainedComments().forEach(Node::remove);
        copy.walk(Node::removeComment);
        var fingerprint = unit.getImports().stream().map(item -> item.getNameAsString() + ":"
                + item.isStatic() + ":" + item.isAsterisk()).sorted().toList() + "\n" + copy;
        var methods = new LinkedHashMap<String, MethodSnapshot>();
        for (var member : copy.getMembers()) {
            String signature;
            if (member instanceof CallableDeclaration<?> callable) {
                signature = signature(callable);
            } else if (member instanceof CompactConstructorDeclaration && copy instanceof RecordDeclaration record) {
                signature = "<init>" + parameters(record.getParameters());
            } else {
                continue;
            }
            var location = new Location(path, member.getBegin().orElseThrow().line, member.getEnd().orElseThrow().line);
            methods.put(signature, new MethodSnapshot(location, member.toString()));
        }
        return new JavaType(path, start, end, fingerprint, methods);
    }

    private static String signature(CallableDeclaration<?> callable) {
        var name = callable instanceof ConstructorDeclaration ? "<init>" : callable.getNameAsString();
        return name + parameters(callable.getParameters());
    }

    private static String parameters(List<com.github.javaparser.ast.body.Parameter> parameters) {
        return parameters.stream().map(p -> p.getType().asString() + (p.isVarArgs() ? "[]" : ""))
                .collect(java.util.stream.Collectors.joining(", ", "(", ")"));
    }

    Map<String, List<Edge>> reverseEdges() {
        var reverse = new HashMap<String, List<Edge>>();
        for (var edge : edges) {
            reverse.computeIfAbsent(edge.to(), key -> new ArrayList<>()).add(edge);
        }
        return reverse;
    }

    record MethodSnapshot(Location location, String fingerprint) {}
    record JavaType(String path, int startLine, int endLine, String fingerprint, Map<String, MethodSnapshot> methods) {
        Location location() {
            return new Location(path, startLine, endLine);
        }
    }

    record Location(String path, int startLine, int endLine) {}
    record Edge(String from, String to, String kind, String path, int line, String receiver) {
        Edge(String from, String to, String kind, String path, int line) {
            this(from, to, kind, path, line, null);
        }
    }
}
