import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Independent of the production SCC, subset DP and insertion algorithms.
// Vertices are indexed by their zero-based position in the proposed order.
export function certify(snapshot) {
  const order = snapshot.groups.flatMap(group => group.order);
  const rank = new Map(order.map((type, i) => [type, i]));
  assert.equal(rank.size, snapshot.classes);
  const edges = snapshot.links.map(e => [rank.get(e.from), rank.get(e.to)])
    .sort(([a, b], [c, d]) => a - c || b - d);
  const outgoing = order.map(() => new Set());
  const pending = [];
  for (const [from, to] of edges) {
    if (from < to) pending.push([from, to]);
    else outgoing[from].add(to);
  }
  // Remove every reciprocal pair before searching for longer cycles.
  const cycles = [];
  const remaining = [];
  for (const [from, to] of pending) {
    if (outgoing[to].delete(from)) cycles.push([from, to]);
    else remaining.push([from, to]);
  }
  // Find edge-disjoint return paths in the remaining backward-only DAG.
  // Greedy packing may leave a gap even if the supplied order is optimal.
  for (const [from, to] of remaining) {
    const parent = new Map([[to, null]]);
    const queue = [to];
    for (const node of queue) {
      if (parent.has(from)) break;
      for (const next of outgoing[node]) {
        if (next < from || parent.has(next)) continue;
        parent.set(next, node);
        queue.push(next);
      }
    }
    if (!parent.has(from)) continue;
    const path = [from];
    for (let node = from; node !== to;) {
      const previous = parent.get(node);
      outgoing[previous].delete(node);
      path.push(previous);
      node = previous;
    }
    cycles.push(path.reverse());
  }
  const proof = { sha: snapshot.sha, order, edges, cycles };
  const result = verify(proof);
  assert.equal(result.cost, snapshot.cost);
  assert.equal(result.dependencies, snapshot.dependencies);
  return proof;
}

export function verify({ sha, order, edges, cycles }) {
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert.ok(Array.isArray(order) && order.length > 0, 'Empty class graph');
  assert.ok(order.every(t => typeof t === 'string' && t.length));
  assert.equal(new Set(order).size, order.length, 'Duplicate class');
  const index = n => Number.isInteger(n) && n >= 0 && n < order.length;
  const available = new Set();
  let cost = 0;
  for (const pair of edges) {
    const [from, to] = pair;
    assert.ok(pair.length === 2 && index(from) && index(to) && from !== to, 'Invalid edge');
    available.add(from + ':' + to);
    if (from < to) cost++;
  }
  assert.equal(available.size, edges.length, 'Duplicate edge');
  for (const cycle of cycles) {
    assert.ok(cycle.length >= 2 && cycle.every(index) && new Set(cycle).size === cycle.length, 'Invalid cycle');
    for (const [i, node] of cycle.entries()) {
      const next = cycle[(i + 1) % cycle.length];
      assert.ok(available.delete(node + ':' + next), 'Missing or reused directed edge');
    }
  }
  return { sha, classes: order.length, dependencies: edges.length, cost, lowerBound: cycles.length,
    gap: cost - cycles.length, optimal: cost === cycles.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , input, output] = process.argv;
  if (!input || process.argv.length > 4) throw Error('需要证书文件，或排序结果和新证书路径');
  const data = JSON.parse(readFileSync(input, 'utf8'));
  const proof = output ? certify(data) : data;
  const result = verify(proof);
  if (output) writeFileSync(output, JSON.stringify(proof) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(result, null, 2));
}
