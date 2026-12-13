package edu.graduation.regression;

import com.github.javaparser.ast.body.VariableDeclarator;
import com.github.javaparser.ast.expr.BinaryExpr;
import com.github.javaparser.ast.expr.Expression;
import com.github.javaparser.ast.expr.FieldAccessExpr;
import com.github.javaparser.ast.expr.NameExpr;
import com.github.javaparser.resolution.declarations.ResolvedValueDeclaration;
import com.github.javaparser.symbolsolver.javaparsermodel.declarations.JavaParserFieldDeclaration;
import com.github.javaparser.symbolsolver.javaparsermodel.declarations.JavaParserVariableDeclaration;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.Set;

/** Evaluate only source-backed string constants, without loading project classes. */
final class ResourceName {
    private final Set<VariableDeclarator> visiting = Collections.newSetFromMap(new IdentityHashMap<>());
    private int remaining = 128;

    private ResourceName() {}

    static String evaluate(Expression expression) {
        try {
            return new ResourceName().value(expression);
        } catch (RuntimeException unresolved) {
            // An unresolved argument must not discard the already resolved method call.
            return null;
        }
    }

    private String value(Expression expression) {
        // Bound repeated expansion even when a solver returns fresh AST nodes.
        if (--remaining < 0) return null;
        if (expression.isStringLiteralExpr()) {
            String text = expression.asStringLiteralExpr().asString();
            return text.length() <= 4096 ? text : null;
        }
        if (expression.isEnclosedExpr()) return value(expression.asEnclosedExpr().getInner());
        if (expression instanceof BinaryExpr sum && sum.getOperator() == BinaryExpr.Operator.PLUS) {
            String left = value(sum.getLeft());
            if (left == null) return null;
            String right = value(sum.getRight());
            return right != null && left.length() + right.length() <= 4096 ? left + right : null;
        }
        ResolvedValueDeclaration resolved;
        if (expression instanceof NameExpr name) resolved = name.resolve();
        else if (expression instanceof FieldAccessExpr field) resolved = field.resolve();
        else return null;

        VariableDeclarator variable;
        if (resolved instanceof JavaParserFieldDeclaration field && field.isStatic() && field.getWrappedNode().isFinal()) {
            variable = field.getVariableDeclarator();
        } else if (resolved instanceof JavaParserVariableDeclaration local && local.getWrappedNode().isFinal()) {
            variable = local.getVariableDeclarator();
        } else {
            return null;
        }
        if (!visiting.add(variable)) return null;
        try {
            return variable.getInitializer().map(this::value).orElse(null);
        } finally {
            visiting.remove(variable);
        }
    }
}
