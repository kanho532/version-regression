package edu.graduation.regression;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.eclipse.jgit.diff.DiffEntry;
import org.eclipse.jgit.diff.DiffFormatter;
import org.eclipse.jgit.lib.FileMode;
import org.eclipse.jgit.lib.Repository;
import org.eclipse.jgit.revwalk.RevCommit;
import org.eclipse.jgit.revwalk.RevWalk;
import org.eclipse.jgit.storage.file.FileRepositoryBuilder;
import org.eclipse.jgit.treewalk.TreeWalk;

final class GitVersions implements AutoCloseable {
    static final String SOURCE_ROOT = "src/main/java/";
    static final String SERVICES = "src/main/resources/META-INF/services/";
    private final Repository repository;

    private final String module;
    final String prefix;

    GitVersions(Path path, String module) throws IOException {
        if (module.length() > 256 || (!module.isEmpty()
                && !module.matches("[A-Za-z0-9_][A-Za-z0-9_.-]*(/[A-Za-z0-9_][A-Za-z0-9_.-]*)*"))) {
            throw new IllegalArgumentException("Invalid module path");
        }
        this.module = module;
        prefix = module.isEmpty() ? "" : module + "/";
        var builder = new FileRepositoryBuilder().findGitDir(path.toAbsolutePath().toFile());
        if (builder.getGitDir() == null) {
            throw new IOException("No Git repository at " + path);
        }
        repository = builder.setMustExist(true).build();
    }

    RevCommit resolve(String revision) throws IOException {
        var id = repository.resolve(revision + "^{commit}");
        if (id == null) {
            throw new IOException("Unknown commit: " + revision);
        }
        try (var walk = new RevWalk(repository)) {
            return walk.parseCommit(id);
        }
    }

    List<FileChange> diff(RevCommit base, RevCommit target) throws IOException {
        try (var formatter = new DiffFormatter(OutputStream.nullOutputStream())) {
            formatter.setRepository(repository);
            // Restrict both trees before rename detection so boundary moves become adds/deletes.
            if (!module.isEmpty()) {
                formatter.setPathFilter(org.eclipse.jgit.treewalk.filter.PathFilter.create(module));
            }
            formatter.setDetectRenames(true);
            var changes = new ArrayList<FileChange>();
            for (var entry : formatter.scan(base.getTree(), target.getTree())) {
                var edits = new ArrayList<LineEdit>();
                if (isJava(path(entry.getOldPath())) || isJava(path(entry.getNewPath()))) {
                    for (var edit : formatter.toFileHeader(entry).toEditList()) {
                        edits.add(new LineEdit(edit.getBeginA() + 1, edit.getEndA() + 1,
                                edit.getBeginB() + 1, edit.getEndB() + 1));
                    }
                }
                changes.add(new FileChange(entry.getChangeType().name(), path(entry.getOldPath()),
                        path(entry.getNewPath()), edits));
            }
            return changes;
        }
    }

    List<String> providers(RevCommit commit, String path) throws IOException {
        try (var tree = TreeWalk.forPath(repository, path, commit.getTree())) {
            if (tree == null) return List.of();
            var mode = tree.getFileMode(0);
            if (!mode.equals(FileMode.REGULAR_FILE) && !mode.equals(FileMode.EXECUTABLE_FILE)) {
                throw new IOException("Unsupported service entry");
            }
            var blob = repository.open(tree.getObjectId(0));
            if (blob.getSize() > 2_000_000) throw new IOException("Service descriptor exceeds 2 MB");
            var text = StandardCharsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(blob.getBytes())).toString();
            var providers = new java.util.LinkedHashSet<String>();
            for (var line : text.lines().toList()) {
                var name = line.split("#", 2)[0].trim();
                if (name.isEmpty()) continue;
                if (!javax.lang.model.SourceVersion.isName(name)) throw new IOException("Invalid provider name");
                providers.add(name);
            }
            return List.copyOf(providers);
        }
    }

    List<String> materializeSources(RevCommit commit, Path snapshotRoot, List<String> diagnostics,
                                    Set<String> unavailablePaths, String sourceRoot)
            throws IOException {
        var paths = new ArrayList<String>();
        var root = snapshotRoot.toAbsolutePath().normalize();
        try (var tree = new TreeWalk(repository)) {
            tree.addTree(commit.getTree());
            tree.setRecursive(true);
            while (tree.next()) {
                var path = tree.getPathString();
                if (!path.startsWith(sourceRoot) || !path.endsWith(".java")) {
                    continue;
                }
                var file = root.resolve(path.substring(sourceRoot.length())).normalize();
                var mode = tree.getFileMode(0);
                if (!file.startsWith(root) || (!mode.equals(FileMode.REGULAR_FILE)
                        && !mode.equals(FileMode.EXECUTABLE_FILE))) {
                    diagnostics.add("Unsupported source entry: " + path);
                    unavailablePaths.add(path);
                    continue;
                }
                var blob = repository.open(tree.getObjectId(0));
                if (blob.getSize() > 2_000_000) {
                    diagnostics.add("Source exceeds 2 MB: " + path);
                    unavailablePaths.add(path);
                    continue;
                }
                Files.createDirectories(file.getParent());
                Files.writeString(file, new String(blob.getBytes(), StandardCharsets.UTF_8),
                        StandardCharsets.UTF_8, java.nio.file.StandardOpenOption.CREATE_NEW);
                paths.add(path);
            }
        }
        return paths;
    }

    void visitTests(RevCommit commit, List<String> warnings, java.util.function.BiConsumer<String, String> visit)
            throws IOException {
        visitSources(commit, "src/test/java/", warnings, visit);
    }

    void visitSources(RevCommit commit, String sourceRoot, List<String> warnings,
                      java.util.function.BiConsumer<String, String> visit) throws IOException {
        boolean tests = sourceRoot.equals("src/test/java/");
        try (var tree = new TreeWalk(repository)) {
            tree.addTree(commit.getTree());
            tree.setRecursive(true);
            while (tree.next()) {
                var path = tree.getPathString();
                if (!path.startsWith(prefix + sourceRoot) || !path.endsWith(".java")) continue;
                var mode = tree.getFileMode(0);
                if (!mode.equals(FileMode.REGULAR_FILE) && !mode.equals(FileMode.EXECUTABLE_FILE)) {
                    warnings.add((tests ? "Unsupported test entry: " : "Unsupported source entry: ") + path);
                    continue;
                }
                var blob = repository.open(tree.getObjectId(0));
                if (blob.getSize() > 2_000_000) {
                    warnings.add((tests ? "Test source" : "Source") + " exceeds 2 MB: " + path);
                    continue;
                }
                visit.accept(path, new String(blob.getBytes(), StandardCharsets.UTF_8));
            }
        }
    }

    boolean isJava(String path) {
        return path != null && path.startsWith(prefix + SOURCE_ROOT) && path.endsWith(".java");
    }

    private static String path(String value) {
        return DiffEntry.DEV_NULL.equals(value) ? null : value;
    }

    @Override
    public void close() {
        repository.close();
    }

    record FileChange(String kind, String oldPath, String newPath, List<LineEdit> edits) {}
    record LineEdit(int oldStart, int oldEndExclusive, int newStart, int newEndExclusive) {}
}
