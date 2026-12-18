package edu.graduation.regression;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;

final class MethodGraph {
    record Id(String type, String signature) {}
    record Call(Id from, Id to, String kind, String path, int line) {}
    record Route(String side, Id changed, Id caller, List<Call> calls) {}

    private final Map<Id, List<Call>> incoming = new HashMap<>();

    MethodGraph(JavaSnapshot snapshot) {
        this(snapshot.methodCalls());
    }

    MethodGraph(List<Call> calls) {
        for (var call : calls) {
            incoming.computeIfAbsent(call.to(), key -> new ArrayList<>()).add(call);
        }
    }

    void collect(List<ImpactAnalysis.TypeChange> changes, String side, int depth,
                 Map<String, List<Route>> byType) {
        for (var change : changes) {
            for (var method : change.methods()) {
                if ((side.equals("BASE") ? method.before() : method.after()) == null) continue;
                var seed = new Id(change.type(), method.signature());
                var visited = new HashSet<Id>();
                var queue = new ArrayDeque<Route>();
                visited.add(seed);
                queue.add(new Route(side, seed, seed, List.of()));
                while (!queue.isEmpty()) {
                    var current = queue.removeFirst();
                    if (current.calls().size() >= depth) continue;
                    for (var call : incoming.getOrDefault(current.caller(), List.of())) {
                        if (!visited.add(call.from())) continue;
                        var path = new ArrayList<Call>();
                        path.add(call);
                        path.addAll(current.calls());
                        var route = new Route(side, seed, call.from(), List.copyOf(path));
                        byType.computeIfAbsent(call.from().type(), key -> new ArrayList<>()).add(route);
                        queue.addLast(route);
                    }
                }
            }
        }
    }
}
