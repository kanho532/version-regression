package edu.graduation.regression;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.javaparser.JavaParser;
import com.github.javaparser.ParserConfiguration;
import com.github.javaparser.ast.body.ClassOrInterfaceDeclaration;
import com.github.javaparser.ast.body.MethodDeclaration;
import java.nio.file.Path;
import java.util.*;
import java.util.stream.Collectors;

/** Inspect production signatures without loading project classes or build plugins. */
public final class RegressionEntries {
    record Input(String repo, String module, String sha, List<String> types) {}
    record Field(String name, String type, String qualified) {}
    record Shape(String type, boolean contract, List<Field> constructor, List<Field> setters, List<Field> accessors) {}
    record Entry(String type, String signature, String method, String returns, String mode, List<Field> fields,
                 List<String> dependencies, String path, int line, List<String> calls, String resultType) {}
    record Factory(String type, int arity, String name) {}

    public static void main(String[] args) throws Exception {
        var mapper = new ObjectMapper();
        var in = mapper.readValue(System.in, Input.class);
        var parser = new JavaParser(new ParserConfiguration().setLanguageLevel(ParserConfiguration.LanguageLevel.JAVA_21));
        var entries = new ArrayList<Entry>();
        var shapes = new ArrayList<Shape>();
        var factories = new ArrayList<Factory>();
        var warnings = new ArrayList<String>();
        var paths = in.types().stream().map(t -> GitVersions.SOURCE_ROOT + t.replace('.', '/') + ".java").toList();
        try (var git = new GitVersions(Path.of(in.repo()), in.module())) {
            git.visitSources(git.resolve(in.sha()), GitVersions.SOURCE_ROOT, warnings, (path, source) -> {
                if (paths.stream().noneMatch(path::endsWith)) return;
                var result = parser.parse(source);
                if (!result.isSuccessful()) {
                    warnings.add("Cannot parse " + path);
                    return;
                }
                var unit = result.getResult().orElseThrow();
                for (var owner : unit.getTypes()) {
                    var type = owner.getFullyQualifiedName().orElse("");
                    if (!in.types().contains(type) || !owner.isPublic()) continue;
                    var imports = new HashMap<String, String>();
                    unit.getImports().stream().filter(x -> !x.isAsterisk() && !x.isStatic())
                            .forEach(x -> imports.put(x.getName().getIdentifier(), x.getNameAsString()));
                    var pkg = unit.getPackageDeclaration().map(p -> p.getNameAsString() + ".").orElse("");
                    java.util.function.Function<String,String> qualified = t ->
                        t.matches("[A-Z][a-zA-Z0-9_]*") && !t.equals("String") ? imports.getOrDefault(t, pkg + t) : t;
                    java.util.function.Function<com.github.javaparser.ast.body.Parameter,Field> field =
                        p -> new Field(p.getNameAsString(), p.getTypeAsString(), qualified.apply(p.getTypeAsString()));
                    var ctor = owner.getConstructors().stream().filter(c -> c.isPublic() || c.isAnnotationPresent("Autowired")).toList();
                    boolean contract = owner instanceof ClassOrInterfaceDeclaration c && (c.isInterface() || c.isAbstract());
                    var parameters = owner.isRecordDeclaration() ? owner.asRecordDeclaration().getParameters().stream().map(field).toList()
                            : ctor.size() == 1 ? ctor.getFirst().getParameters().stream().map(field).toList() : List.<Field>of();
                    var setters = new ArrayList<Field>();
                    var accessors = new ArrayList<Field>();
                    if (owner.isRecordDeclaration()) accessors.addAll(parameters);
                    for (var m : owner.getMethods()) {
                        if (m.isStatic() || !m.isPublic()) continue;
                        var key = m.getNameAsString();
                        if (key.matches("set[A-Z].*") && m.getParameters().size() == 1) {
                            var f = field.apply(m.getParameter(0));
                            setters.add(new Field(Character.toLowerCase(key.charAt(3)) + key.substring(4), f.type(), f.qualified()));
                        }
                        if (m.getParameters().isEmpty() && key.matches("(get|is)[A-Z].*"))
                            accessors.add(new Field(key, m.getTypeAsString(), qualified.apply(m.getTypeAsString())));
                    }
                    shapes.add(new Shape(type, contract, parameters, setters, accessors));
                    if (contract) continue;
                    var deps = new LinkedHashSet<String>();
                    if (ctor.size() == 1) ctor.getFirst().getParameters().forEach(p -> deps.add(p.getTypeAsString()));
                    owner.getFields().stream().filter(f -> f.isAnnotationPresent("Autowired") || f.isAnnotationPresent("Inject"))
                            .forEach(f -> f.getVariables().forEach(v -> deps.add(v.getTypeAsString())));
                    var injections = deps.stream().filter(t -> t.matches("[A-Z][A-Za-z0-9_]*") && !t.equals("String"))
                            .map(t -> imports.getOrDefault(t, pkg + t)).toList();
                    var spring = owner.getAnnotations().stream().anyMatch(a -> Set.of("Service", "RestController",
                            "Controller", "Component", "Repository").contains(a.getName().getIdentifier()));
                    for (MethodDeclaration m : owner.getMethods()) {
                        if (!m.isPublic() || m.getBody().isEmpty() || m.getParameters().stream().anyMatch(p -> p.isVarArgs())) continue;
                        String name = m.getNameAsString();
                        if (m.isStatic() && m.getTypeAsString().equals(owner.getNameAsString())
                                && Set.of("of", "from", "create", "valueOf", "getInstance").contains(name))
                            factories.add(new Factory(type, m.getParameters().size(), name));
                        var fields = m.getParameters().stream().map(field).toList();
                        String signature = name + fields.stream().map(Field::type).collect(Collectors.joining(", ", "(", ")"));
                        var calls = m.findAll(com.github.javaparser.ast.expr.MethodCallExpr.class).stream()
                                .map(c -> c.getNameAsString()).distinct().toList();
                        entries.add(new Entry(type, signature, name, m.getTypeAsString(),
                                m.isStatic() ? "STATIC" : spring ? "SPRING" : "INSTANCE", fields,
                                spring && !m.isStatic() ? injections : List.of(), path, m.getBegin().orElseThrow().line, calls,
                                qualified.apply(m.getTypeAsString())));
                    }
                }
            });
        }
        System.out.write(mapper.writeValueAsBytes(Map.of("entries", entries, "shapes", shapes, "factories", factories, "warnings", warnings)));
    }
}
