// A duplicate selector cannot be resolved to a unique declaration.
export function testIndex(snapshot) {
  const index = new Map();
  for (const method of snapshot?.methods ?? []) {
    index.set(method.test, index.has(method.test) ? null : method);
  }
  return index;
}

export function sourceCheck(before, after) {
  if (!before?.methodHash || !after?.methodHash || !before.unitHash || !after.unitHash) return 'TEST_SOURCE_UNKNOWN';
  if (before.methodHash !== after.methodHash || before.framework !== after.framework) return 'TEST_METHOD_CHANGED';
  const shared = before.contextHash && after.contextHash;
  const sameContext = shared ? before.contextHash === after.contextHash : before.unitHash === after.unitHash;
  if (!sameContext) return 'TEST_CONTEXT_CHANGED';
  return 'UNCHANGED';
}
