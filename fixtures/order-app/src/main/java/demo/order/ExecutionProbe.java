package demo.order;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.StringJoiner;

final class ExecutionProbe {
    static synchronized void capture() {
        String file = System.getProperty("order.probe");
        if (file == null) return;
        try {
            var walker = StackWalker.getInstance(StackWalker.Option.RETAIN_CLASS_REFERENCE);
            var frames = walker.walk(stream -> stream.skip(1).limit(24).toList());
            var trace = new StringJoiner("\t");
            for (StackWalker.StackFrame frame : frames) {
                if (!frame.getClassName().startsWith("demo.order.")) break;
                var signature = new StringJoiner(", ", frame.getMethodName() + "(", ")");
                for (Class<?> parameter : frame.getMethodType().parameterArray()) {
                    signature.add(parameter.getSimpleName());
                }
                trace.add(frame.getClassName() + "#" + signature + ":" + frame.getLineNumber());
            }
            Files.writeString(Path.of(file), trace + "\n", StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        } catch (IOException | RuntimeException error) {
            System.err.println("Order stack capture unavailable: " + error.getClass().getSimpleName());
        }
    }
}
