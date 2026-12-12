package edu.graduation.regression;

import com.github.javaparser.ast.Node;
import com.github.javaparser.ast.body.MethodDeclaration;
import com.github.javaparser.ast.body.VariableDeclarator;
import com.github.javaparser.ast.expr.LambdaExpr;
import com.github.javaparser.ast.expr.NameExpr;
import com.github.javaparser.ast.expr.VariableDeclarationExpr;
import com.github.javaparser.ast.stmt.BlockStmt;
import com.github.javaparser.ast.stmt.CatchClause;
import com.github.javaparser.ast.stmt.ExpressionStmt;
import com.github.javaparser.ast.stmt.ForEachStmt;
import com.github.javaparser.ast.stmt.ForStmt;
import com.github.javaparser.ast.stmt.TryStmt;
import com.github.javaparser.ast.type.Type;
import java.util.Optional;

// Empty means no local declaration. A present empty name shadows fields without guessing a type.
final class LocalReceiver {
    private static String name(Type type) {
        return type.isClassOrInterfaceType() ? type.asClassOrInterfaceType().getNameWithScope() : "";
    }

    private static String name(VariableDeclarator variable) {
        if (!variable.getType().isVarType()) return name(variable.getType());
        return variable.getInitializer().filter(e -> e.isObjectCreationExpr())
                .map(e -> e.asObjectCreationExpr().getType().getNameWithScope()).orElse("");
    }

    private static Optional<String> declaration(Node node, NameExpr use) {
        if (node instanceof ExpressionStmt statement) node = statement.getExpression();
        if (!(node instanceof VariableDeclarationExpr expression)) return Optional.empty();
        return expression.getVariables().stream()
                .filter(v -> v.getNameAsString().equals(use.getNameAsString()))
                .filter(v -> v.getName().getBegin().orElseThrow().isBefore(use.getBegin().orElseThrow()))
                .findFirst().map(LocalReceiver::name);
    }

    static Optional<String> lookup(NameExpr use) {
        var id = use.getNameAsString();
        Node child = use;
        while (child.getParentNode().isPresent()) {
            var parent = child.getParentNode().orElseThrow();
            if (parent instanceof MethodDeclaration method) {
                return method.getParameters().stream().filter(p -> p.getNameAsString().equals(id))
                        .findFirst().map(p -> p.isVarArgs() ? "" : name(p.getType()));
            }
            if (parent instanceof BlockStmt block) {
                for (var statement : block.getStatements()) {
                    var match = declaration(statement, use);
                    if (match.isPresent()) return match;
                    if (statement == child) break;
                }
            } else if (parent instanceof LambdaExpr lambda) {
                for (var parameter : lambda.getParameters()) {
                    if (parameter.getNameAsString().equals(id)) return Optional.of(name(parameter.getType()));
                }
            } else if (parent instanceof CatchClause clause && clause.getParameter().getNameAsString().equals(id)) {
                return Optional.of(name(clause.getParameter().getType()));
            } else if (parent instanceof ForEachStmt loop && child == loop.getBody()) {
                var match = declaration(loop.getVariable(), use);
                if (match.isPresent()) return match;
            } else if (parent instanceof ForStmt loop) {
                for (var init : loop.getInitialization()) {
                    var match = declaration(init, use);
                    if (match.isPresent()) return match;
                }
            } else if (parent instanceof TryStmt attempt && (child == attempt.getTryBlock() || child instanceof VariableDeclarationExpr)) {
                for (var resource : attempt.getResources()) {
                    var match = declaration(resource, use);
                    if (match.isPresent()) return match;
                }
            }
            child = parent;
        }
        return Optional.empty();
    }
}
