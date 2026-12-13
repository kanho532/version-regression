package edu.graduation.regression;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import edu.graduation.regression.GitVersions.FileChange;
import edu.graduation.regression.JavaSnapshot.Edge;
import edu.graduation.regression.JavaSnapshot.Location;
import edu.graduation.regression.JavaSnapshot.JavaType;

final class ImpactAnalysis {
    List<TypeChange> changes(JavaSnapshot base, JavaSnapshot target, List<FileChange> files) {
        var names = new TreeSet<>(base.types().keySet());
        names.addAll(target.types().keySet());
        var result = new ArrayList<TypeChange>();
        for (var name : names) {
            var oldType = base.types().get(name);
            var newType = target.types().get(name);
            if (oldType == null) {
                boolean uncertain = base.unavailablePaths().contains(newType.path()) || files.stream()
                        .anyMatch(file -> newType.path().equals(file.newPath()) && file.oldPath() != null
                                && base.unavailablePaths().contains(file.oldPath()));
                result.add(change(name, uncertain ? "UNKNOWN" : "ADDED", null, newType));
            } else if (newType == null) {
                boolean uncertain = target.unavailablePaths().contains(oldType.path()) || files.stream()
                        .anyMatch(file -> oldType.path().equals(file.oldPath()) && file.newPath() != null
                                && target.unavailablePaths().contains(file.newPath()));
                result.add(change(name, uncertain ? "UNKNOWN" : "DELETED", oldType, null));
            } else if (!oldType.fingerprint().equals(newType.fingerprint())) {
                result.add(change(name, "MODIFIED", oldType, newType));
            } else if (!oldType.path().equals(newType.path())) {
                result.add(change(name, "MOVED", oldType, newType));
            }
        }
        return result;
    }

    List<Impact> walk(JavaSnapshot snapshot, List<TypeChange> changes, List<ServiceChange> services,
                      List<ResourceChange> resources, String side, int maxDepth) {
        var reverse = snapshot.reverseEdges();
        var result = new ArrayList<Impact>();
        var seeds = new java.util.LinkedHashSet<String>();
        changes.forEach(change -> seeds.add(change.type()));
        resources.stream().filter(read -> read.side().equals(side)).forEach(read -> seeds.add(read.type()));
        var sourceSeeds = Set.copyOf(seeds);
        var bindings = new java.util.HashMap<String, Set<String>>();
        for (var service : services) {
            var providers = new HashSet<>(side.equals("BASE") ? service.before() : service.after());
            var contract = service.path().substring(service.path().lastIndexOf('/') + 1);
            for (var provider : service.affectedProviders()) {
                if (providers.contains(provider)) {
                    seeds.add(provider);
                    bindings.computeIfAbsent(provider, key -> new HashSet<>()).add(contract);
                }
            }
        }
        for (var seed : seeds) {
            if (!snapshot.types().containsKey(seed)) {
                continue;
            }
            var queued = new ArrayDeque<Visit>();
            var visited = new HashSet<String>();
            queued.add(new Visit(seed, List.of()));
            visited.add(seed);
            while (!queued.isEmpty()) {
                var current = queued.remove();
                var incoming = reverse.getOrDefault(current.type(), List.of());
                int depth = current.path().size();
                if (depth == 0 && !sourceSeeds.contains(seed)) {
                    incoming = incoming.stream().filter(edge -> edge.kind().equals("INTERFACE_DISPATCH")
                            && bindings.get(seed).contains(edge.receiver())).toList();
                }
                boolean hasMore = depth == maxDepth
                        && incoming.stream().anyMatch(edge -> !visited.contains(edge.from()));
                result.add(new Impact(side, seed, current.type(), depth, current.path(), hasMore));
                if (depth == maxDepth) {
                    continue;
                }
                for (var edge : incoming) {
                    if (visited.add(edge.from())) {
                        var path = new ArrayList<>(current.path());
                        path.addFirst(edge);
                        queued.add(new Visit(edge.from(), Collections.unmodifiableList(path)));
                    }
                }
            }
        }
        return result.stream().sorted(Comparator.comparingInt(Impact::distance)
                .thenComparing(Impact::affectedType).thenComparing(Impact::seed)).toList();
    }

    private TypeChange change(String type, String kind, JavaType before, JavaType after) {
        var methods = new ArrayList<MethodChange>();
        var signatures = new TreeSet<String>();
        if (!kind.equals("UNKNOWN")) {
            if (before != null) signatures.addAll(before.methods().keySet());
            if (after != null) signatures.addAll(after.methods().keySet());
        }
        for (var signature : signatures) {
            var oldMethod = before == null ? null : before.methods().get(signature);
            var newMethod = after == null ? null : after.methods().get(signature);
            if (oldMethod == null) {
                methods.add(new MethodChange(signature, "ADDED", null, newMethod.location()));
            } else if (newMethod == null) {
                methods.add(new MethodChange(signature, "DELETED", oldMethod.location(), null));
            } else if (!oldMethod.fingerprint().equals(newMethod.fingerprint())) {
                methods.add(new MethodChange(signature, "MODIFIED", oldMethod.location(), newMethod.location()));
            }
        }
        return new TypeChange(type, kind, before == null ? null : before.location(),
                after == null ? null : after.location(), methods);
    }

    record MethodChange(String signature, String kind, Location before, Location after) {}
    record TypeChange(String type, String kind, Location before, Location after, List<MethodChange> methods) {}
    record Impact(String side, String seed, String affectedType, int distance, List<Edge> path, boolean depthLimited) {}
    private record Visit(String type, List<Edge> path) {}
}
