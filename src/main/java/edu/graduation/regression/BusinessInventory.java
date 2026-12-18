package edu.graduation.regression;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.javaparser.JavaParser;
import com.github.javaparser.ParserConfiguration;
import com.github.javaparser.ast.body.MethodDeclaration;
import com.github.javaparser.ast.expr.*;
import java.util.*;

/** Normalize business predicates only. The compiled production source is never rewritten. */
public final class BusinessInventory {
    record Request(String type, String method, boolean isStatic, List<String> parameters,
                   String returns, List<String> slots, Map<String, String> bindings, List<String> sources) {}

    public static void main(String[] args) throws Exception {
        var mapper = new ObjectMapper();
        var input = mapper.readValue(System.in, Request.class);
        System.out.write(mapper.writeValueAsBytes(input.sources().stream().map(s -> inspect(s, input)).toList()));
    }

    private static String simple(String type) {
        return type.substring(type.lastIndexOf('.') + 1);
    }

    record Inspection(String signature, int startLine, int endLine, BranchInventory.Inventory inventory) {}

    private static Inspection inspect(String source, Request req) {
        var parser = new JavaParser(new ParserConfiguration().setLanguageLevel(ParserConfiguration.LanguageLevel.JAVA_21));
        var result = parser.parse(source);
        if (!result.isSuccessful()) throw new IllegalArgumentException("无法解析业务源码");
        var owner = result.getResult().orElseThrow().getTypes().stream()
                .filter(t -> t.isPublic() && t.getFullyQualifiedName().orElse("").equals(req.type()))
                .findFirst().orElseThrow(() -> new IllegalArgumentException("需要公开顶层类型"));
        var candidates = owner.getMethodsByName(req.method()).stream()
                .filter(m -> m.isPublic() && m.isStatic() == req.isStatic() && m.getBody().isPresent()
                        && simple(m.getTypeAsString()).equals(simple(req.returns()))
                        && m.getParameters().stream().noneMatch(p -> p.isVarArgs())
                        && m.getParameters().stream().map(p -> simple(p.getTypeAsString())).toList()
                        .equals(req.parameters().stream().map(BusinessInventory::simple).toList())).toList();
        if (candidates.size() != 1) throw new IllegalArgumentException("找不到唯一匹配的公开方法，请检查模式和参数类型");
        var method = candidates.getFirst().clone();
        var body = method.getBody().orElseThrow();
        var bindings = new HashMap<String, String>();
        req.bindings().forEach((key, value) -> {
            var parts = key.split("\\.", 2);
            var prefix = parts[0].equals("self") ? "this" : method.getParameter(Integer.parseInt(parts[0])).getNameAsString();
            bindings.put(prefix + (parts.length == 2 ? "." + parts[1] : ""), value);
        });
        var constants = new HashMap<String, Expression>();
        for (var field : owner.getFields()) {
            if (!field.isStatic() || !field.isFinal()) continue;
            for (var v : field.getVariables()) v.getInitializer().filter(Expression::isLiteralExpr)
                    .ifPresent(literal -> constants.put(v.getNameAsString(), literal));
        }
        PredicateFlow.project(owner, method, body);
        for (var comparison : body.findAll(BinaryExpr.class)) {
            if (comparison.getOperator() != BinaryExpr.Operator.EQUALS && comparison.getOperator() != BinaryExpr.Operator.NOT_EQUALS) continue;
            var arg = comparison.getLeft().isNullLiteralExpr() ? comparison.getRight()
                    : comparison.getRight().isNullLiteralExpr() ? comparison.getLeft() : null;
            if (arg != null && bindings.containsKey(path(arg)))
                comparison.replace(new BooleanLiteralExpr(comparison.getOperator() == BinaryExpr.Operator.NOT_EQUALS));
        }
        // Match outermost property chains before visiting their component getters.
        for (var expr : body.findAll(Expression.class)) {
            String key = path(expr);
            var slot = bindings.get(key);
            if (slot == null && expr.isNameExpr() && method.getParameterByName(key).isEmpty())
                slot = bindings.get("this." + key);
            if (slot != null && !slot.isEmpty()) expr.replace(new NameExpr(slot));
            else if (expr.isNameExpr() && constants.containsKey(key) && method.getParameterByName(key).isEmpty())
                expr.replace(constants.get(key).clone());
            else if (expr.isMethodCallExpr()) {
                var call = expr.asMethodCallExpr();
                if (call.getNameAsString().equals("isEmpty") && call.getArguments().isEmpty() && call.getScope().isPresent()) {
                    call.setName("length");
                    var parent = call.getParentNode().orElseThrow();
                    parent.replace(call, new EnclosedExpr(new BinaryExpr(call, new IntegerLiteralExpr("0"), BinaryExpr.Operator.EQUALS)));
                }
            }
        }
        var normalized = "package analysis; public class Bound { public static int probe() " + body + " }";
        var inventory = BranchInventory.read(new BranchInventory.Request("analysis.Bound", "probe",
                List.of(), "int", List.of(normalized))).getFirst();
        var signature = req.method() + method.getParameters().stream().map(p -> p.getType().asString())
                .collect(java.util.stream.Collectors.joining(", ", "(", ")"));
        return new Inspection(signature, method.getBegin().orElseThrow().line, method.getEnd().orElseThrow().line,
                new BranchInventory.Inventory(req.slots(), withBoundaries(parser, inventory.decisions())));
    }

    // A pair of widely separated inputs may cover both outcomes but miss an
    // off-by-one. Keep exact and adjacent integer boundaries as separate goals.
    private static List<BranchInventory.Decision> withBoundaries(JavaParser parser, List<BranchInventory.Decision> decisions) {
        var enriched = new ArrayList<>(decisions);
        var seen = new HashSet<String>();
        for (var decision : decisions) {
            var parsed = parser.parseExpression(decision.condition()).getResult();
            if (parsed.isEmpty() || !parsed.get().isBinaryExpr()) continue;
            var binary = parsed.get().asBinaryExpr();
            if (!EnumSet.of(BinaryExpr.Operator.LESS, BinaryExpr.Operator.LESS_EQUALS, BinaryExpr.Operator.GREATER,
                    BinaryExpr.Operator.GREATER_EQUALS, BinaryExpr.Operator.EQUALS, BinaryExpr.Operator.NOT_EQUALS)
                    .contains(binary.getOperator())) continue;
            var variable = binary.getLeft();
            var constant = binary.getRight();
            if (variable.toString().matches("-?[0-9]+")) {
                variable = binary.getRight();
                constant = binary.getLeft();
            }
            if (!constant.toString().matches("-?[0-9]{1,10}") || !variable.toString().contains("slot")) continue;
            long limit = Long.parseLong(constant.toString());
            for (long value = limit - 1; value <= limit + 1; value++) {
                String goal = "(" + variable + ") == " + value;
                if (enriched.size() >= 200) return enriched;
                if (seen.add(goal + decision.guards()))
                    enriched.add(new BranchInventory.Decision(decision.line(), goal, decision.guards(), "boundary"));
            }
        }
        return enriched;
    }

    private static String path(Expression expr) {
        if (expr.isEnclosedExpr()) return path(expr.asEnclosedExpr().getInner());
        if (expr.isNameExpr() || expr.isThisExpr()) return expr.toString();
        if (expr.isFieldAccessExpr()) {
            var f = expr.asFieldAccessExpr();
            return path(f.getScope()) + "." + f.getNameAsString();
        }
        if (expr.isMethodCallExpr()) {
            var call = expr.asMethodCallExpr();
            if (!call.getArguments().isEmpty()) return "#";
            var property = call.getNameAsString();
            if (property.matches("(get|is)[A-Z].*")) {
                int i = property.startsWith("get") ? 3 : 2;
                property = Character.toLowerCase(property.charAt(i)) + property.substring(i + 1);
            }
            return call.getScope().map(BusinessInventory::path).orElse("this") + "." + property;
        }
        return "#";
    }
}
