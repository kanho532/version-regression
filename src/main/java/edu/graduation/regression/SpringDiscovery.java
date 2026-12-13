package edu.graduation.regression;

import com.github.javaparser.JavaParser;
import com.github.javaparser.ParserConfiguration;
import com.github.javaparser.ast.CompilationUnit;
import com.github.javaparser.ast.body.ClassOrInterfaceDeclaration;
import com.github.javaparser.ast.body.Parameter;
import com.github.javaparser.ast.expr.AnnotationExpr;
import com.github.javaparser.ast.expr.Expression;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.eclipse.jgit.revwalk.RevCommit;

/** Static source candidates only. Response expectations must come from an independent rule. */
final class SpringDiscovery {
    private static final String WEB = "org.springframework.web.bind.annotation.";
    record Result(String sha, List<Route> routes, List<String> diagnostics) {}
    record Route(String path, String file, int line, String controller, String method, List<Query> query) {}
    record Query(String name, String type, boolean required, Long minimum, Long maximum) {}

    static Result read(GitVersions git, RevCommit commit) throws IOException {
        var parser = new JavaParser(new ParserConfiguration().setLanguageLevel(ParserConfiguration.LanguageLevel.JAVA_21));
        var diagnostics = new ArrayList<String>();
        var routes = new ArrayList<Route>();
        git.visitSources(commit, GitVersions.SOURCE_ROOT, diagnostics, (file, source) -> {
            var parsed = parser.parse(source);
            if (!parsed.isSuccessful()) {
                diagnostics.add(file + " Java 解析失败");
                return;
            }
            var unit = parsed.getResult().orElseThrow();
            for (var type : unit.findAll(ClassOrInterfaceDeclaration.class)) {
                if (type.getAnnotations().stream().noneMatch(a -> matches(unit, a, WEB + "RestController"))) continue;
                for (var method : type.getMethods()) {
                    var mappings = method.getAnnotations().stream()
                            .filter(a -> a.getName().getIdentifier().endsWith("Mapping")).toList();
                    if (mappings.isEmpty()) continue;
                    int line = method.getBegin().orElseThrow().line;
                    try {
                        if (mappings.size() != 1 || !matches(unit, mappings.getFirst(), WEB + "GetMapping"))
                            throw new IllegalArgumentException("仅接受明确的 GetMapping");
                        String base = "";
                        for (var a : type.getAnnotations()) {
                            if (a.getName().getIdentifier().endsWith("Mapping")) {
                                if (!matches(unit, a, WEB + "RequestMapping"))
                                    throw new IllegalArgumentException("类级映射无法确认");
                                base = path(a);
                            }
                        }
                        String suffix = path(mappings.getFirst());
                        String route = ("/" + base + (suffix.isEmpty() ? "" : "/" + suffix)).replaceAll("/+", "/");
                        if (!route.matches("/[a-zA-Z0-9_-]+(/[a-zA-Z0-9_-]+)*/?"))
                            throw new IllegalArgumentException("路径模板或动态路径待确认");
                        var query = method.getParameters().stream().map(p -> query(unit, p)).toList();
                        routes.add(new Route(route, file, line, type.getFullyQualifiedName().orElse(type.getNameAsString()),
                                method.getNameAsString(), query));
                    } catch (IllegalArgumentException ex) {
                        diagnostics.add(file + ":" + line + " " + method.getNameAsString() + " " + ex.getMessage());
                    }
                }
            }
        });
        return new Result(commit.name(), routes, diagnostics);
    }

    private static boolean matches(CompilationUnit unit, AnnotationExpr a, String fqcn) {
        String name = a.getNameAsString();
        if (name.equals(fqcn)) return true;
        if (name.contains(".") || !fqcn.endsWith("." + name)) return false;
        var imports = unit.getImports().stream().filter(i -> !i.isStatic()).toList();
        var explicit = imports.stream().filter(i -> !i.isAsterisk() && i.getNameAsString().endsWith("." + name)).toList();
        if (!explicit.isEmpty()) return explicit.size() == 1 && explicit.getFirst().getNameAsString().equals(fqcn);
        return imports.stream().anyMatch(i -> i.isAsterisk() && fqcn.equals(i.getNameAsString() + "." + name));
    }

    private static Map<String, Expression> values(AnnotationExpr annotation, Set<String> allowed) {
        var result = new HashMap<String, Expression>();
        if (annotation.isSingleMemberAnnotationExpr())
            result.put("value", annotation.asSingleMemberAnnotationExpr().getMemberValue());
        if (annotation.isNormalAnnotationExpr()) {
            for (var pair : annotation.asNormalAnnotationExpr().getPairs()) {
                if (!allowed.contains(pair.getNameAsString()) || result.put(pair.getNameAsString(), pair.getValue()) != null)
                    throw new IllegalArgumentException("不支持的注解属性 " + pair.getNameAsString());
            }
        }
        return result;
    }

    private static String literal(Map<String, Expression> options, String alias) {
        if (options.containsKey(alias) && options.containsKey("value"))
            throw new IllegalArgumentException("注解存在多个别名");
        var value = options.getOrDefault(alias, options.get("value"));
        if (value == null) return "";
        if (!value.isStringLiteralExpr()) throw new IllegalArgumentException("需要字符串字面量");
        return value.asStringLiteralExpr().asString();
    }

    private static String path(AnnotationExpr annotation) {
        return literal(values(annotation, Set.of("path", "value")), "path");
    }

    private static Query query(CompilationUnit unit, Parameter parameter) {
        String type = switch (parameter.getTypeAsString()) {
            case "int", "Integer", "long", "Long" -> "integer";
            case "boolean", "Boolean" -> "boolean";
            case "String" -> "string";
            default -> throw new IllegalArgumentException("查询参数类型待确认");
        };
        String name = null;
        boolean required = true;
        Long min = null, max = null;
        for (var a : parameter.getAnnotations()) {
            if (matches(unit, a, WEB + "RequestParam")) {
                var options = values(a, Set.of("name", "value", "required"));
                name = literal(options, "name");
                if (options.containsKey("required")) {
                    var value = options.get("required");
                    if (!value.isBooleanLiteralExpr()) throw new IllegalArgumentException("必填标识待确认");
                    required = value.asBooleanLiteralExpr().getValue();
                }
            } else {
                String kind = a.getName().getIdentifier();
                if (!(kind.equals("Min") || kind.equals("Max")) || !type.equals("integer")
                        || !(matches(unit, a, "jakarta.validation.constraints." + kind)
                        || matches(unit, a, "javax.validation.constraints." + kind)))
                    throw new IllegalArgumentException("参数约束待确认");
                var value = values(a, Set.of("value", "message")).get("value");
                if (value == null || !value.toString().matches("-?(0|[1-9][0-9]*)[lL]?"))
                    throw new IllegalArgumentException("边界值待确认");
                long limit = Long.parseLong(value.toString().replaceFirst("[lL]$", ""));
                if (kind.equals("Min")) min = limit;
                else max = limit;
            }
        }
        if (name == null || name.isBlank() || parameter.isVarArgs())
            throw new IllegalArgumentException("需要明确命名的 RequestParam");
        return new Query(name, type, required, min, max);
    }
}
