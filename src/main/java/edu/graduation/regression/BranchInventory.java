package edu.graduation.regression;

import com.github.javaparser.JavaParser;
import com.github.javaparser.ParserConfiguration;
import com.github.javaparser.ast.Node;
import com.github.javaparser.ast.body.ClassOrInterfaceDeclaration;
import com.github.javaparser.ast.body.MethodDeclaration;
import com.github.javaparser.ast.expr.BinaryExpr;
import com.github.javaparser.ast.expr.ConditionalExpr;
import com.github.javaparser.ast.expr.Expression;
import com.github.javaparser.ast.expr.LambdaExpr;
import com.github.javaparser.ast.expr.NameExpr;
import com.github.javaparser.ast.expr.EnclosedExpr;
import com.github.javaparser.ast.expr.AssignExpr;
import com.github.javaparser.ast.expr.UnaryExpr;
import com.github.javaparser.ast.expr.SwitchExpr;
import com.github.javaparser.ast.stmt.BlockStmt;
import com.github.javaparser.ast.stmt.IfStmt;
import com.github.javaparser.ast.stmt.Statement;
import com.github.javaparser.ast.stmt.SwitchEntry;
import com.github.javaparser.ast.stmt.SwitchStmt;
import java.util.ArrayList;
import java.util.List;

/** Syntactic evidence only. No method invocation or inferred expected values. */
final class BranchInventory {
    record Request(String type, String method, List<String> parameters, String returns, List<String> sources) {}
    record Decision(int line, String condition, List<String> guards, String context) {}
    record Inventory(List<String> names, List<Decision> decisions) {}

    static List<Inventory> read(Request request) {
        return request.sources().stream().map(source -> inspect(source, request)).toList();
    }

    private static Inventory inspect(String source, Request request) {
        var parser = new JavaParser(new ParserConfiguration().setLanguageLevel(ParserConfiguration.LanguageLevel.JAVA_21));
        var parsed = parser.parse(source);
        if (!parsed.isSuccessful()) throw new IllegalArgumentException("无法解析 Java 生产源码");
        var unit = parsed.getResult().orElseThrow();
        var methods = unit.getTypes().stream()
                .filter(t -> t.isPublic() && t.getFullyQualifiedName().orElse("").equals(request.type()))
                .flatMap(t -> t.getMethodsByName(request.method()).stream())
                .filter(m -> m.isPublic() && m.isStatic() && m.getBody().isPresent()
                        && m.getTypeAsString().equals(request.returns())
                        && m.getParameters().stream().noneMatch(p -> p.isVarArgs())
                        && m.getParameters().stream().map(p -> p.getTypeAsString()).toList().equals(request.parameters()))
                .toList();
        if (methods.size() != 1) throw new IllegalArgumentException("未找到唯一匹配的 public static 方法");
        var method = methods.getFirst();
        var decisions = new ArrayList<Decision>();
        expandLocals(method);
        visit(method.getBody().orElseThrow(), List.of(), decisions);
        return new Inventory(method.getParameters().stream().map(p -> p.getNameAsString()).toList(), decisions);
    }

    // Only inline a single initialized local from the outer block. Reassignment
    // or increments can invalidate its dependencies, so skip such methods.
    private static void expandLocals(MethodDeclaration method) {
        if (!method.findAll(AssignExpr.class).isEmpty() || method.findAll(UnaryExpr.class).stream()
                .anyMatch(e -> e.getOperator().name().matches(".*(INCREMENT|DECREMENT)"))) return;
        var statements = method.getBody().orElseThrow().getStatements();
        int replacements = 0;
        for (int i = 0; i < statements.size(); i++) {
            var stmt = statements.get(i);
            if (!stmt.isExpressionStmt()) continue;
            var expr = stmt.asExpressionStmt().getExpression();
            if (!expr.isVariableDeclarationExpr()) continue;
            var vars = expr.asVariableDeclarationExpr().getVariables();
            if (vars.size() != 1 || vars.get(0).getInitializer().isEmpty()) continue;
            var variable = vars.get(0);
            var value = variable.getInitializer().orElseThrow();
            if (value.toString().length() > 300) continue;
            for (int j = i + 1; j < statements.size(); j++) {
                for (var use : statements.get(j).findAll(NameExpr.class)) {
                    if (!use.getNameAsString().equals(variable.getNameAsString())) continue;
                    if (++replacements > 64) return;
                    use.replace(new EnclosedExpr(value.clone()).setRange(use.getRange().orElseThrow()));
                }
            }
        }
    }

    private static List<String> plus(List<String> guards, String condition) {
        var result = new ArrayList<>(guards);
        result.add(condition);
        return result;
    }

    private static boolean terminal(Statement statement) {
        if (statement.isBlockStmt()) {
            var block = statement.asBlockStmt().getStatements();
            return !block.isEmpty() && terminal(block.get(block.size() - 1));
        }
        return statement.isReturnStmt() || statement.isThrowStmt();
    }

    private static void decision(Expression test, Node owner, List<String> guards, List<Decision> out) {
        out.add(new Decision(test.getBegin().orElseThrow().line, test.toString(), guards, owner.toString()));
        if (out.size() > 128) throw new IllegalArgumentException("方法分支过多，请缩小分析范围");
    }

    private static void visit(Node node, List<String> guards, List<Decision> out) {
        if (node instanceof LambdaExpr || node instanceof ClassOrInterfaceDeclaration || node instanceof MethodDeclaration) return;
        if (node instanceof BlockStmt block) {
            var path = guards;
            for (var stmt : block.getStatements()) {
                visit(stmt, path, out);
                if (terminal(stmt)) break;
                if (stmt instanceof IfStmt branch && terminal(branch.getThenStmt()) && branch.getElseStmt().isEmpty())
                    path = plus(path, "!(" + branch.getCondition() + ")");
            }
        } else if (node instanceof IfStmt branch) {
            var test = branch.getCondition();
            decision(test, branch, guards, out);
            visit(test, guards, out);
            visit(branch.getThenStmt(), plus(guards, test.toString()), out);
            branch.getElseStmt().ifPresent(s -> visit(s, plus(guards, "!(" + test + ")"), out));
        } else if (node instanceof ConditionalExpr ternary) {
            var test = ternary.getCondition();
            decision(test, ternary, guards, out);
            visit(test, guards, out);
            visit(ternary.getThenExpr(), plus(guards, test.toString()), out);
            visit(ternary.getElseExpr(), plus(guards, "!(" + test + ")"), out);
        } else if (node instanceof SwitchStmt selection) {
            cases(selection.getSelector(), selection.getEntries(), guards, out);
        } else if (node instanceof SwitchExpr selection) {
            cases(selection.getSelector(), selection.getEntries(), guards, out);
        } else {
            if (node instanceof BinaryExpr e && switch (e.getOperator()) {
                case AND, OR, EQUALS, NOT_EQUALS, LESS, LESS_EQUALS, GREATER, GREATER_EQUALS -> true;
                default -> false;
            } && !(node.getParentNode().orElse(null) instanceof IfStmt)
                && !(node.getParentNode().orElse(null) instanceof ConditionalExpr)) {
                decision(e, e, guards, out);
            }
            if (node instanceof BinaryExpr e && (e.getOperator() == BinaryExpr.Operator.AND
                    || e.getOperator() == BinaryExpr.Operator.OR)) {
                visit(e.getLeft(), guards, out);
                var left = e.getLeft().toString();
                visit(e.getRight(), plus(guards, e.getOperator() == BinaryExpr.Operator.AND ? left : "!(" + left + ")"), out);
            } else {
                for (Node child : node.getChildNodes()) visit(child, guards, out);
            }
        }
    }

    private static void cases(Expression selector, List<SwitchEntry> entries, List<String> guards, List<Decision> out) {
        var all = entries.stream().flatMap(e -> e.getLabels().stream())
                .map(v -> "(" + selector + ") == (" + v + ")").toList();
        var pending = new ArrayList<String>();
        for (var entry : entries) {
            for (var label : entry.getLabels()) pending.add("(" + selector + ") == (" + label + ")");
            if (entry.getLabels().isEmpty()) pending.add(all.isEmpty() ? "true" : "!(" + String.join(" || ", all) + ")");
            if (entry.getStatements().isEmpty()) continue;
            var test = String.join(" || ", pending);
            out.add(new Decision(entry.getBegin().orElseThrow().line, test, guards, entry.toString()));
            if (out.size() > 128) throw new IllegalArgumentException("方法分支过多，请缩小分析范围");
            visit(entry, plus(guards, test), out);
            pending.clear();
        }
    }
}
