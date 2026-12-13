// Read NUL-delimited git ls-tree -rz output without consulting the working tree.
export function validModule(path) {
  return path === '' || (path.length <= 256 && path.split('/').every(part => /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(part)));
}

export function moduleInventory(tree) {
  const modules = new Map();
  const poms = new Set();
  const unsupported = new Set();
  for (const entry of tree.split('\0')) {
    if (!/^100(?:644|755) blob /.test(entry)) continue;
    const path = entry.slice(entry.indexOf('\t') + 1);
    if (path === 'pom.xml' || path.endsWith('/pom.xml')) {
      poms.add(path.slice(0, -7).replace(/\/$/, ''));
      continue;
    }
    const match = /^(?:(.*)\/)?src\/(main|test)\/java\/.+\.java$/s.exec(path);
    if (!match) continue;
    const module = match[1] ?? '';
    if (!validModule(module)) {
      unsupported.add(module);
      continue;
    }
    const row = modules.get(module) ?? { module, javaFiles: 0, testFiles: 0 };
    row[match[2] === 'main' ? 'javaFiles' : 'testFiles']++;
    modules.set(module, row);
  }
  return {
    modules: [...modules.keys()].sort().map(module => ({ ...modules.get(module), pom: poms.has(module) })),
    unsupported: [...unsupported].sort()
  };
}
