// Group numbers and ordering can change even when a component has identical members.
function index(snapshot) {
  const classes = new Set();
  const cyclic = new Set();
  const groups = new Map();
  for (const { order } of snapshot.groups) {
    for (const type of order) classes.add(type);
    if (order.length < 2) continue;
    const members = [...order].sort();
    groups.set(JSON.stringify(members), members);
    for (const type of members) cyclic.add(type);
  }
  const pending = new Map(snapshot.pending.map(edge => [JSON.stringify([edge.from, edge.to]), edge]));
  return { classes, cyclic, groups, pending };
}

function difference(a, b) {
  return [...a.keys()].filter(key => !b.has(key)).sort().map(key => a.get(key));
}

export function compareIntegration(base, target) {
  if (base.projectId !== target.projectId) throw Error('无法跨项目比较类集成顺序');
  const a = index(base);
  const b = index(target);
  const transitions = (from, to) => [...from.cyclic].filter(t => !to.cyclic.has(t)).sort()
    .map(type => ({ type, presentOnBothSides: to.classes.has(type) }));
  const summary = (s, i) => ({ sha: s.sha, classes: s.classes, dependencies: s.dependencies,
    cycles: i.groups.size, cyclicTypes: i.cyclic.size, cost: s.cost, diagnostics: s.diagnostics.length });
  return { projectId: base.projectId, base: summary(base, a), target: summary(target, b),
    entered: transitions(b, a), exited: transitions(a, b),
    previousGroups: difference(a.groups, b.groups), currentGroups: difference(b.groups, a.groups),
    newlyPending: difference(b.pending, a.pending), noLongerPending: difference(a.pending, b.pending) };
}
