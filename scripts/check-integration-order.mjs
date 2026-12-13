import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { integrationOrder, analyzeOrder } from './integration-order.mjs';
import { createFixture } from './create-fixture.mjs';
import { git } from './runtime.mjs';

const edge = (from, to, line = 1) => ({ from, to, line, path: from + '.java', kind: 'TYPE' });
const graph = { types: ['A', 'B', 'C', 'D', 'E'], edges: [
  edge('A','B'), edge('B','C', 5), edge('B','C'), edge('C','B'), edge('C','D'), edge('D','D')
] };
const result = integrationOrder(graph);
assert.equal(result.dependencies, 4);
assert.equal(result.cycles, 1);
assert.deepEqual(result.pending, [{ ...edge('B','C'), returnPath: [edge('C','B')] }]);
assert.deepEqual(result, integrationOrder({ types: graph.types.reverse(), edges: graph.edges.reverse() }));
assert.throws(() => integrationOrder({ types: [], edges: [edge('A','B')] }));
function permutations(nodes) {
  return nodes.length ? nodes.flatMap(n => permutations(nodes.filter(m => m !== n)).map(rest => [n, ...rest])) : [[]];
}
const types = ['A','B','C','D'];
const orders = permutations(types);
const all = types.flatMap(n => types.filter(m => m !== n).map(m => edge(n, m)));
for (let mask = 0; mask < 4096; mask++) {
  const edges = all.filter((_, i) => mask & (1 << i));
  const r = integrationOrder({ types, edges });
  const cost = order => edges.filter(e => order.indexOf(e.from) < order.indexOf(e.to)).length;
  assert.equal(r.cost, Math.min(...orders.map(cost)));
  assert.equal(cost(r.groups.flatMap(g => g.order)), r.cost);
  assert.equal(r.lowerBound, r.cost);
  // Connect the 4-node graph to a reciprocal star to exercise the large-group
  // reduction with an independently known optimum (12 fixed pairs).
  const padded = [...types, ...Array.from({ length: 9 }, (_, i) => 'P' + i)];
  const star = padded.filter(n => n !== 'P0')
    .flatMap(n => [edge('P0', n), edge(n, 'P0')]);
  const reduced = integrationOrder({ types: padded, edges: [...edges, ...star] });
  assert.equal(reduced.groups.length, 1);
  assert.equal(reduced.cost, r.cost + 12);
  assert.equal(reduced.gap, 0);
  const distance = types.map(a => types.map(b => a === b ? 0 :
    edges.some(e => e.from === a && e.to === b) ? 1 : Infinity));
  for (let k = 0; k < 4; k++) for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    distance[i][j] = Math.min(distance[i][j], distance[i][k] + distance[k][j]);
  }
  for (const e of r.pending) {
    assert.equal(e.returnPath.length, distance[types.indexOf(e.to)][types.indexOf(e.from)]);
    let at = e.to;
    for (const step of e.returnPath) {
      assert.ok(edges.includes(step));
      assert.equal(step.from, at);
      at = step.to;
    }
    assert.equal(at, e.from);
  }
}
const large = Array.from({ length: 60 }, (_, i) => 'T' + i);
const cycle = integrationOrder({ types: large, edges: large.map((n, i) => edge(n, large[(i + 1) % large.length])) });
assert.equal(cycle.groups[0].algorithm, 'GREEDY');
assert.equal(cycle.cost, 1);
assert.equal(cycle.pending[0].returnPath.length, 59);
let seed = 73;
let improvements = 0;
const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32);
for (let iteration = 0; iteration < 50; iteration++) {
  const nodes = large.slice(0, 13 + iteration % 10);
  const edges = nodes.flatMap((n, i) => nodes.filter((m, j) => i !== j &&
    (j === (i + 1) % nodes.length || random() < 0.16)).map(m => edge(n, m)));
  const r = integrationOrder({ types: nodes, edges });
  const [group] = r.groups;
  assert.equal(r.groups.length, 1);
  const cost = order => edges.filter(e => order.indexOf(e.from) < order.indexOf(e.to)).length;
  assert.equal(cost(group.order), r.cost);
  assert.ok(r.lowerBound <= r.cost && r.cost <= r.insertionCost && r.insertionCost <= r.previousCost && r.previousCost <= r.lexicalCost);
  assert.equal(r.gap, r.cost - r.lowerBound);
  if (nodes.length <= 16) assert.equal(r.gap, 0);
  if (r.cost < r.previousCost) improvements++;
  assert.ok(group.converged);
  for (const n of nodes) {
    for (let i = 0; i < nodes.length; i++) {
      const candidate = group.order.filter(m => m !== n);
      candidate.splice(i, 0, n);
      assert.ok(cost(candidate) >= r.cost);
    }
  }
}
assert.ok(improvements > 0);
console.log('Strict improvements on', improvements, 'of 50 seeded cyclic graphs.');
const repo = createFixture();
const actual = analyzeOrder(repo, 'defect');
assert.equal(actual.sha, git(repo, 'rev-parse', 'defect').trim());
const order = actual.groups.flatMap(g => g.order);
const policy = order.indexOf('demo.order.DiscountPolicy');
assert.ok(policy >= 0 && policy < order.indexOf('demo.order.CheckoutService'));
console.log('Verified all 4096 four-node digraphs, a 60-class cycle and a committed Java snapshot.');

const moduleRoot = join(repo, 'libs/core/src/main/java/sample');
mkdirSync(moduleRoot, { recursive: true });
writeFileSync(join(moduleRoot, 'Model.java'), 'package sample; public class Model {}');
writeFileSync(join(moduleRoot, 'View.java'), 'package sample; public class View { Model value; }');
git(repo, 'add', 'libs');
git(repo, 'commit', '-m', 'Add nested module');
const nested = analyzeOrder(repo, 'HEAD', 'libs/core');
assert.equal(nested.classes, 2);
assert.equal(nested.dependencies, 1);
assert.equal(nested.links[0].path, 'libs/core/src/main/java/sample/View.java');
assert.throws(() => analyzeOrder(repo, 'HEAD', 'missing'), /未找到/);
assert.throws(() => analyzeOrder(repo, 'HEAD', 'libs/../core'));
console.log('Verified nested module isolation, source paths and missing module rejection.');
