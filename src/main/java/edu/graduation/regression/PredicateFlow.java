package edu.graduation.regression;

import com.github.javaparser.ast.body.MethodDeclaration;
import com.github.javaparser.ast.body.TypeDeclaration;
import com.github.javaparser.ast.expr.*;
import com.github.javaparser.ast.stmt.*;
import java.util.*;

/** Pure syntax projection for input search, never an oracle. */
final class PredicateFlow {
    private static Expression returned(Statement stmt) {
        if (stmt.isBlockStmt()) return returns(stmt.asBlockStmt().getStatements());
        if (stmt.isReturnStmt()) return stmt.asReturnStmt().getExpression().map(Expression::clone).orElse(null);
        return null;
    }

    private static Expression returns(List<Statement> block) {
        if (block.isEmpty() || block.size() > 8) return null;
        var first = block.getFirst();
        if (!first.isIfStmt()) return first.isReturnStmt() ? returned(first) : null;
        var branch = first.asIfStmt();
        var yes = returned(branch.getThenStmt());
        var no = branch.getElseStmt().isPresent() ? returned(branch.getElseStmt().get()) : returns(block.subList(1, block.size()));
        return yes == null || no == null ? null : new ConditionalExpr(branch.getCondition().clone(), yes, no);
    }

    static void project(TypeDeclaration<?> owner, MethodDeclaration method, BlockStmt body) {
        int budget = 48;
        for (int depth = 0; depth < 4 && budget > 0; depth++) {
            boolean changed = false;
            for (var call : body.findAll(MethodCallExpr.class)) {
                if (budget == 0 || call.getScope().filter(s -> !s.isThisExpr()).isPresent()) continue;
                var helpers = owner.getMethodsByName(call.getNameAsString()).stream()
                        .filter(m -> m.getParameters().size() == call.getArguments().size()).toList();
                if (helpers.size() != 1 || call.getNameAsString().equals(method.getNameAsString())) continue;
                var helper = helpers.getFirst();
                if (helper.getBody().isEmpty() || call.toString().length() > 400) continue;
                var value = returns(helper.getBody().get().getStatements());
                if (value == null || value.toString().length() > 400 || !value.findAll(AssignExpr.class).isEmpty()) continue;
                if (value.findAll(MethodCallExpr.class).stream().anyMatch(c -> c.getNameAsString().equals(helper.getNameAsString()))) continue;
                var copy = new EnclosedExpr(value);
                for (var name : copy.findAll(NameExpr.class)) {
                    for (int i = 0; i < helper.getParameters().size(); i++)
                        if (helper.getParameter(i).getNameAsString().equals(name.getNameAsString()))
                            name.replace(new EnclosedExpr(call.getArgument(i).clone()));
                }
                if (copy.toString().length() > 1600) continue;
                call.replace(copy);
                changed = true;
                budget--;
            }
            if (!changed) break;
        }
        for (var cast : body.findAll(CastExpr.class).reversed()) {
            var value = cast.getExpression();
            if (cast.getTypeAsString().equals("long")) cast.replace(new EnclosedExpr(value.clone()));
            else if (cast.getTypeAsString().equals("int"))
                cast.replace(new EnclosedExpr(new BinaryExpr(value.clone(), new IntegerLiteralExpr("0"), BinaryExpr.Operator.BINARY_OR)));
        }
        for (var literal : body.findAll(LongLiteralExpr.class)) {
            var digits = literal.getValue().replace("_", "").replaceFirst("[lL]$", "");
            if (digits.matches("[0-9]{1,15}")) literal.replace(new IntegerLiteralExpr(digits));
        }
        for (var call : body.findAll(MethodCallExpr.class)) {
            var scope = call.getScope().map(Object::toString).orElse("");
            if (scope.equals("Objects") || scope.equals("java.util.Objects")) {
                if (call.getArguments().size() == 2 && call.getNameAsString().equals("equals"))
                    call.replace(new EnclosedExpr(new BinaryExpr(call.getArgument(0).clone(), call.getArgument(1).clone(), BinaryExpr.Operator.EQUALS)));
                if (call.getArguments().size() == 1 && Set.of("isNull", "nonNull").contains(call.getNameAsString()))
                    call.replace(new EnclosedExpr(new BinaryExpr(call.getArgument(0).clone(), new NullLiteralExpr(),
                            call.getNameAsString().equals("isNull") ? BinaryExpr.Operator.EQUALS : BinaryExpr.Operator.NOT_EQUALS)));
            }
        }
    }
}
