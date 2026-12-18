import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.LinkedHashSet;
import java.util.zip.ZipFile;

/** Match exact imported classes in the project-local Maven cache, without loading them. */
public final class CacheIndex {
    public static void main(String[] args) throws Exception {
        var base = Path.of(".local", "m2");
        if (!Files.isDirectory(base, LinkOption.NOFOLLOW_LINKS)) return;
        var keys = new LinkedHashSet<String>();
        var input = new BufferedReader(new InputStreamReader(System.in));
        for (String key : input.lines().limit(64).toList()) {
            if (key.matches("[A-Za-z_][\\w]*(\\.[a-zA-Z_]\\w*)+")) keys.add(key);
        }
        try (var paths = Files.walk(base, 24)) {
            var files = paths.filter(p -> p.toString().endsWith(".jar"))
                    .filter(p -> Files.isRegularFile(p, LinkOption.NOFOLLOW_LINKS)).limit(4001).toList();
            if (files.size() > 4000) return; // an incomplete search cannot establish uniqueness
            for (var file : files) {
                var relative = base.relativize(file);
                int n = relative.getNameCount();
                if (n < 4 || Files.size(file) >= 67108864) continue;
                String artifact = relative.getName(n-3).toString();
                String version = relative.getName(n-2).toString();
                if (!file.getFileName().toString().equals(artifact + "-" + version + ".jar")) continue;
                String group = relative.subpath(0,n-3).toString().replace('\\','.').replace('/','.');
                String gav = group + ":" + artifact + ":" + version;
                if (!gav.matches("[\\w.-]+:[\\w.-]+:[\\w.-]+")) continue;
                try (var zip = new ZipFile(file.toFile())) {
                    for (var key : keys) {
                        if (zip.getEntry(key.replace('.', '/') + ".class") != null)
                            System.out.println(key + " " + gav);
                    }
                } catch (java.util.zip.ZipException corrupt) {
                    // An invalid archive cannot supply a usable provider.
                }
            }
        }
    }
}
