// Group numbers and ordering can change even when a component has identical members.
const keyOf = edge => JSON.stringify([edge.from, edge.to]);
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
  const pairs = edges => new Map(edges.map(edge => [keyOf(edge), edge]));
  const ranks = new Map(snapshot.groups.flatMap(g => g.order).map((type, i) => [type, i + 1]));
  return { classes, cyclic, groups, ranks, pending: pairs(snapshot.pending), links: pairs(snapshot.links) };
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
  function evidence(graph, edge) {
    const link = graph.links.get(keyOf(edge));
    return link ? { path: link.path, line: link.line, kind: link.kind,
      fromRank: graph.ranks.get(edge.from), toRank: graph.ranks.get(edge.to) } : null;
  }
  function explain(edge) {
    const before = evidence(a, edge);
    const after = evidence(b, edge);
    const cause = !before ? 'TARGET_ONLY' : !after ? 'BASE_ONLY' : 'ORDER_REVERSED';
    return { ...edge, cause, before, after };
  }
  return { projectId: base.projectId, base: summary(base, a), target: summary(target, b),
    entered: transitions(b, a), exited: transitions(a, b),
    previousGroups: difference(a.groups, b.groups), currentGroups: difference(b.groups, a.groups),
    addedLinks: difference(b.links, a.links), removedLinks: difference(a.links, b.links),
    newlyPending: difference(b.pending, a.pending).map(explain),
    noLongerPending: difference(a.pending, b.pending).map(explain) };
}
