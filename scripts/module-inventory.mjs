// Read NUL-delimited git ls-tree -rz output without consulting the working tree.
export function validModule(path) {
  return path === '' || (path.length <= 256 && path.split('/').every(part => /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(part)));
}

function indexTree(tree) {
  const modules = new Map();
  const poms = new Map();
  const unsupported = new Set();
  for (const entry of tree.split('\0')) {
    if (!/^100(?:644|755) blob /.test(entry)) continue;
    const oid = entry.slice(12, entry.indexOf('\t'));
    const path = entry.slice(entry.indexOf('\t') + 1);
    if (path === 'pom.xml' || path.endsWith('/pom.xml')) {
      poms.set(path === 'pom.xml' ? '' : path.slice(0, -8), oid);
      continue;
    }
    const match = /^(?:(.*)\/)?src\/(main|test)\/java\/.+\.java$/s.exec(path);
    if (!match) continue;
    const module = match[1] ?? '';
    if (!validModule(module)) {
      unsupported.add(module);
      continue;
    }
    const row = modules.get(module) ?? { main: new Map(), test: new Map() };
    row[match[2]].set(path, oid);
    modules.set(module, row);
  }
  return { modules, poms, unsupported };
}

function changes(before = new Map(), after = new Map()) {
  let added = 0, deleted = 0, modified = 0;
  for (const [path, oid] of before) {
    if (!after.has(path)) deleted++;
    else if (oid !== after.get(path)) modified++;
  }
  for (const path of after.keys()) if (!before.has(path)) added++;
  return { added, deleted, modified, total: added + deleted + modified };
}

export function moduleInventory(tree, baseline) {
  const target = indexTree(tree);
  const base = baseline === undefined ? null : indexTree(baseline);
  const names = new Set([...target.modules.keys(), ...(base?.modules.keys() ?? [])]);
  const modules = [...names].sort().map(module => {
    const after = target.modules.get(module);
    const row = { module, javaFiles: after?.main.size ?? 0, testFiles: after?.test.size ?? 0, pom: target.poms.has(module) };
    if (!base) return row;
    const before = base.modules.get(module);
    const production = changes(before?.main, after?.main);
    const tests = changes(before?.test, after?.test);
    const pomChanged = base.poms.get(module) !== target.poms.get(module);
    const status = !before ? 'ADDED' : !after ? 'DELETED'
      : production.total || tests.total || pomChanged ? 'MODIFIED' : 'UNCHANGED';
    return { ...row, status, production, tests, pomChanged,
      base: { javaFiles: before?.main.size ?? 0, testFiles: before?.test.size ?? 0, pom: base.poms.has(module) } };
  });
  const unsupported = new Set([...target.unsupported, ...(base?.unsupported ?? [])]);
  return { modules, unsupported: [...unsupported].sort() };
}
