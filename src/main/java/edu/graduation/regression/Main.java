package edu.graduation.regression;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import edu.graduation.regression.GitVersions.FileChange;
import edu.graduation.regression.ImpactAnalysis.Impact;
import edu.graduation.regression.ImpactAnalysis.TypeChange;

public final class Main {
    public static void main(String[] args) {
        try {
            if (args.length == 1 && args[0].equals("--junit-branches")) {
                var json = new ObjectMapper();
                var request = json.readValue(System.in, BranchInventory.Request.class);
                System.out.write(json.writeValueAsBytes(BranchInventory.read(request)));
                System.out.println();
                return;
            }
            if ((args.length == 3 || args.length == 4) && args[0].equals("--spring")) {
                try (var git = new GitVersions(Path.of(args[1]), args.length == 4 ? args[3] : "")) {
                    var routes = SpringDiscovery.read(git, git.resolve(args[2]));
                    System.out.write(new ObjectMapper().writeValueAsBytes(routes));
                    System.out.println();
                }
                return;
            }
            if ((args.length == 3 || args.length == 4) && (args[0].equals("--junit") || args[0].equals("--graph"))) {
                try (var git = new GitVersions(Path.of(args[1]), args.length == 4 ? args[3] : "")) {
                    var commit = git.resolve(args[2]);
                    var snapshot = JavaSnapshot.read(git, commit);
                    Object result = args[0].equals("--graph")
                            ? new Graph(commit.name(), snapshot.types().keySet().stream().sorted().toList(),
                                    snapshot.edges(), snapshot.diagnostics())
                            : JunitDiscovery.read(git, commit, snapshot);
                    System.out.write(new ObjectMapper().writeValueAsBytes(result));
                    System.out.println();
                }
                return;
            }
            if (args.length < 4 || args.length > 6) {
                throw new IllegalArgumentException("Usage: java -jar version-regression.jar <repo> <base> <target> "
                        + "<catalog.json> [max-depth [module]]");
            }
            int depth = args.length >= 5 ? Integer.parseInt(args[4]) : 3;
            if (depth < 0 || depth > 20) {
                throw new IllegalArgumentException("Depth must be between 0 and 20");
            }
            var json = new ObjectMapper();
            var catalog = json.readValue(Path.of(args[3]).toFile(), Catalog.class);
            catalog.validate();
            var report = analyze(Path.of(args[0]), args[1], args[2], catalog, depth, args.length == 6 ? args[5] : "");
            System.out.write(json.writerWithDefaultPrettyPrinter().writeValueAsBytes(report));
            System.out.println();
        } catch (IOException | IllegalArgumentException e) {
            System.err.println(e.getMessage());
            System.exit(1);
        }
    }

    static Report analyze(Path repository, String baseRef, String targetRef, Catalog catalog, int depth, String module)
            throws IOException {
        try (var git = new GitVersions(repository, module)) {
            var base = git.resolve(baseRef);
            var target = git.resolve(targetRef);
            var files = git.diff(base, target);
            var before = JavaSnapshot.read(git, base);
            var after = base.equals(target) ? before : JavaSnapshot.read(git, target);
            if (!module.isEmpty() && before.types().isEmpty() && after.types().isEmpty()) {
                throw new IllegalArgumentException("No Java types found in module " + module);
            }
            var analyzer = new ImpactAnalysis();
            var changes = analyzer.changes(before, after, files);
            var handled = new HashSet<String>();
            var warnings = new ArrayList<>(after.diagnostics());
            var services = ServiceChange.compare(git, base, target, files, handled, warnings);
            for (var service : services) {
                for (var provider : service.affectedProviders()) {
                    if (!before.types().containsKey(provider) && !after.types().containsKey(provider)) {
                        warnings.add("Provider outside project graph: " + provider + " in " + service.path());
                    }
                }
            }
            var resources = new ArrayList<ResourceChange>();
            ResourceChange.match(resources, before, files, "BASE", handled);
            ResourceChange.match(resources, after, files, "TARGET", handled);
            var impacts = new ArrayList<>(analyzer.walk(before, changes, services, resources, "BASE", depth));
            impacts.addAll(analyzer.walk(after, changes, services, resources, "TARGET", depth));

            var recommendations = new ArrayList<Recommendation>();
            var routes = new java.util.HashMap<String, List<MethodGraph.Route>>();
            new MethodGraph(before).collect(changes, "BASE", depth, routes);
            new MethodGraph(after).collect(changes, "TARGET", depth, routes);
            var fileBaseline = new ArrayList<String>();
            var bound = new HashSet<String>();
            for (var item : catalog.cases()) {
                var reasons = impacts.stream()
                        .filter(impact -> item.types().contains(impact.affectedType()))
                        .filter(impact -> after.types().containsKey(impact.affectedType())).toList();
                if (!reasons.isEmpty()) {
                    bound.addAll(item.types());
                    var paths = item.types().stream().distinct().filter(after.types()::containsKey)
                            .flatMap(type -> routes.getOrDefault(type, List.of()).stream()).toList();
                    recommendations.add(new Recommendation(item.id(), item.title(), item.revision(), reasons, paths));
                }
                if (item.types().stream().anyMatch(type -> mappedFileChanged(type, files, before, after))) {
                    fileBaseline.add(item.id());
                }
            }
            recommendations.sort(Comparator.comparingInt(item -> item.reasons().stream()
                    .mapToInt(Impact::distance).min().orElseThrow()));
            var unbound = impacts.stream().map(Impact::affectedType).distinct()
                    .filter(after.types()::containsKey).filter(name -> !bound.contains(name)).sorted().toList();
            var retired = changes.stream().filter(change -> change.kind().equals("DELETED"))
                    .map(TypeChange::type).toList();
            var diagnostics = new Diagnostics(before.diagnostics(), warnings, files.stream()
                    .filter(f -> !git.isJava(f.oldPath()) && !git.isJava(f.newPath()))
                    .filter(f -> (f.oldPath() != null && !handled.contains(f.oldPath()))
                            || (f.newPath() != null && !handled.contains(f.newPath()))).toList());
            var baseTests = JunitDiscovery.read(git, base, before);
            var targetTests = base.equals(target) ? baseTests : JunitDiscovery.read(git, target, after);
            return new Report("1.4", base.name(), target.name(), depth, files, changes, services, resources, impacts, recommendations,
                    fileBaseline, unbound, retired, diagnostics, baseTests, targetTests, module);
        }
    }

    private static boolean mappedFileChanged(String type, List<FileChange> changes, JavaSnapshot before,
                                             JavaSnapshot after) {
        var oldType = before.types().get(type);
        var newType = after.types().get(type);
        return changes.stream().anyMatch(change -> (oldType != null && oldType.path().equals(change.oldPath()))
                || (newType != null && newType.path().equals(change.newPath())));
    }

    record Graph(String sha, List<String> types, List<JavaSnapshot.Edge> edges, List<String> diagnostics) {}

    public record Catalog(List<TestCase> cases) {
        void validate() {
            if (cases == null) {
                throw new IllegalArgumentException("Catalog requires a cases array");
            }
            var ids = new HashSet<String>();
            for (var item : cases) {
                if (item == null || item.id() == null || !item.id().matches("[A-Za-z0-9_-]+")
                        || !ids.add(item.id()) || item.revision() < 1 || item.title() == null
                        || item.title().isBlank() || item.types() == null || item.types().isEmpty()
                        || item.types().stream().anyMatch(type -> type == null || type.isBlank())) {
                    throw new IllegalArgumentException("Invalid or duplicate catalog case: " + item);
                }
            }
        }
    }

    @com.fasterxml.jackson.annotation.JsonIgnoreProperties("junit")
    public record TestCase(String id, String title, int revision, List<String> types) {}
    record Recommendation(String caseId, String title, int revision, List<Impact> reasons, List<MethodGraph.Route> methodPaths) {}
    record Diagnostics(List<String> base, List<String> target, List<FileChange> outsideJavaScope) {}
    record Report(String schemaVersion, String baseSha, String targetSha, int maxDepth, List<FileChange> files,
                  List<TypeChange> changes, List<ServiceChange> serviceChanges,
                  @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_EMPTY)
                  List<ResourceChange> resourceChanges, List<Impact> impacts, List<Recommendation> recommendations,
                  List<String> fileBaseline, List<String> unboundTypes, List<String> removedTypes,
                  Diagnostics diagnostics, JunitDiscovery.Result baseTests, JunitDiscovery.Result targetTests,
                  @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_EMPTY)
                  String module) {}
}
