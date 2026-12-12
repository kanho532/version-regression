// Keep traversal metadata out of JSON reports and frozen plans.
const predecessors = new WeakMap();

// A duplicate selector cannot be resolved to a unique declaration.
export function testIndex(snapshot) {
  const index = new Map();
  const cache = new Map();
  function dependencies(path) {
    if (cache.has(path)) return cache.get(path);
    const paths = new Set([path]);
    const parent = new Map();
    // Set iteration also visits newly inserted entries and terminates on cycles.
    for (const file of paths) {
      for (const ref of [...(snapshot.sources[file]?.references ?? [])].sort()) {
        if (paths.has(ref)) continue;
        parent.set(ref, file);
        paths.add(ref);
      }
    }
    paths.delete(path);
    const result = Object.fromEntries([...paths].sort().map(file => [file, snapshot.sources[file]?.hash]));
    predecessors.set(result, parent);
    cache.set(path, result);
    return result;
  }
  for (const method of snapshot?.methods ?? []) {
    const entry = snapshot.sources ? { ...method, dependencies: dependencies(method.path) } : method;
    index.set(method.test, index.has(method.test) ? null : entry);
  }
  return index;
}

export function changedDependencies(before, after) {
  const a = before?.dependencies;
  const b = after?.dependencies;
  if (!a || !b) return [];
  const files = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...files].filter(path => a[path] !== b[path]).sort();
}

function route(entry, file) {
  const parent = predecessors.get(entry.dependencies);
  if (!parent?.has(file)) return null;
  const path = [file];
  while (parent.has(file)) {
    file = parent.get(file);
    path.push(file);
  }
  return path.reverse();
}

export function dependencyEvidence(before, after) {
  const files = changedDependencies(before, after);
  const paths = files.slice(0, 20).map(file => ({
    file, base: route(before, file), target: route(after, file)
  }));
  return { changedDependencies: files, dependencyPaths: paths };
}

export function sourceCheck(before, after) {
  if (!before?.methodHash || !after?.methodHash || !before.unitHash || !after.unitHash) return 'TEST_SOURCE_UNKNOWN';
  if (before.methodHash !== after.methodHash || before.framework !== after.framework) return 'TEST_METHOD_CHANGED';
  const shared = before.contextHash && after.contextHash;
  const sameContext = shared ? before.contextHash === after.contextHash : before.unitHash === after.unitHash;
  if (!sameContext) return 'TEST_CONTEXT_CHANGED';
  if (Boolean(before.dependencies) !== Boolean(after.dependencies)) return 'TEST_SOURCE_UNKNOWN';
  if (changedDependencies(before, after).length) return 'TEST_DEPENDENCY_CHANGED';
  return 'UNCHANGED';
}
