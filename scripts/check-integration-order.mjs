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
assert.deepEqual(result.pending, [edge('B','C')]);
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
}
const large = Array.from({ length: 60 }, (_, i) => 'T' + i);
const cycle = integrationOrder({ types: large, edges: large.map((n, i) => edge(n, large[(i + 1) % large.length])) });
assert.equal(cycle.groups[0].algorithm, 'GREEDY');
assert.equal(cycle.cost, 1);
const repo = createFixture();
const actual = analyzeOrder(repo, 'defect');
assert.equal(actual.sha, git(repo, 'rev-parse', 'defect').trim());
const order = actual.groups.flatMap(g => g.order);
const policy = order.indexOf('demo.order.DiscountPolicy');
assert.ok(policy >= 0 && policy < order.indexOf('demo.order.CheckoutService'));
console.log('Verified all 4096 four-node digraphs, a 60-class cycle and a committed Java snapshot.');
