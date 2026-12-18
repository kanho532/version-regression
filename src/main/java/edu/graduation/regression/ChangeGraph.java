package edu.graduation.regression;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;

/** An optional JUnit view of the two snapshots, independent of catalog matches. */
public final class ChangeGraph {
    record Input(String repo, String module, String base, String target, int depth,
                 List<ImpactAnalysis.TypeChange> changes) {}
    record View(List<MethodGraph.Route> methods, List<JavaSnapshot.Edge> edges,
                List<String> types, int unresolved, int omitted) {}

    // A possible override is a static hint, never proof of runtime dispatch.
    private record Site(String type, String receiver, int line) {}
    private static MethodGraph methods(JavaSnapshot snapshot) {
        var calls = new ArrayList<>(snapshot.methodCalls());
        var candidates = new LinkedHashMap<Site,List<String>>();
        for (var edge : snapshot.edges()) {
            if (!edge.kind().equals("INTERFACE_DISPATCH")) continue;
            var site = new Site(edge.from(), edge.receiver(), edge.line());
            candidates.computeIfAbsent(site, k -> new ArrayList<>()).add(edge.to());
        }
        for (var call : snapshot.methodCalls()) {
            var site = new Site(call.from().type(), call.to().type(), call.line());
            for (var impl : candidates.getOrDefault(site, List.of())) {
                if (!snapshot.types().get(impl).methods().containsKey(call.to().signature())) continue;
                var target = new MethodGraph.Id(impl, call.to().signature());
                calls.add(new MethodGraph.Call(call.from(), target, "INTERFACE_DISPATCH", call.path(), call.line()));
            }
        }
        return new MethodGraph(calls);
    }

    private static View inspect(GitVersions git, Input input, String side) throws Exception {
        var sha = side.equals("BASE") ? input.base() : input.target();
        var snapshot = JavaSnapshot.read(git, git.resolve(sha));
        var routes = new LinkedHashMap<String, List<MethodGraph.Route>>();
        methods(snapshot).collect(input.changes(), side, input.depth(), routes);
        var methods = new ArrayList<MethodGraph.Route>();
        int omitted = 0;
        for (var group : routes.values()) {
            for (var route : group) {
                if (methods.size() < 5000) methods.add(route);
                else omitted++;
            }
        }
        return new View(methods, snapshot.edges(), snapshot.types().keySet().stream().sorted().toList(),
                snapshot.diagnostics().size(), omitted);
    }

    public static void main(String[] args) throws Exception {
        var json = new ObjectMapper();
        var input = json.readValue(System.in, Input.class);
        try (var git = new GitVersions(Path.of(input.repo()), input.module())) {
            System.out.write(json.writeValueAsBytes(List.of(inspect(git, input, "BASE"), inspect(git, input, "TARGET"))));
        }
    }
}
