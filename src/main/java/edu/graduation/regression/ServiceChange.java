package edu.graduation.regression;

import java.io.IOException;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import org.eclipse.jgit.revwalk.RevCommit;

record ServiceChange(String path, List<String> before, List<String> after, List<String> affectedProviders) {
    static List<ServiceChange> compare(GitVersions git, RevCommit base, RevCommit target,
                                       List<GitVersions.FileChange> files, Set<String> handled,
                                       List<String> warnings) {
        var paths = new TreeSet<String>();
        var services = git.prefix + GitVersions.SERVICES;
        for (var file : files) {
            for (var path : new String[] { file.oldPath(), file.newPath() }) {
                if (path != null && path.startsWith(services)
                        && javax.lang.model.SourceVersion.isName(path.substring(services.length()))) {
                    paths.add(path);
                }
            }
        }
        var result = new java.util.ArrayList<ServiceChange>();
        for (var path : paths) {
            try {
                var before = git.providers(base, path);
                var after = git.providers(target, path);
                handled.add(path);
                if (before.equals(after)) continue;
                var shared = new HashSet<>(before);
                shared.retainAll(after);
                var changed = new TreeSet<>(before);
                changed.addAll(after);
                // Insertions and removals alone do not reorder the remaining providers.
                if (before.stream().filter(shared::contains).toList().equals(after.stream().filter(shared::contains).toList())) {
                    changed.removeAll(shared);
                }
                result.add(new ServiceChange(path, before, after, List.copyOf(changed)));
            } catch (IOException error) {
                warnings.add("Cannot compare service descriptor " + path + ": " + error.getMessage());
            }
        }
        return result;
    }
}
