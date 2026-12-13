import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { certify, verify } from './integration-proof.mjs';
import { integrationOrder } from './integration-order.mjs';

const load = name => JSON.parse(readFileSync(new URL('../fixtures/' + name + '.json', import.meta.url)));
for (const project of ['commons-lang', 'gson']) {
  const proof = load(project + '/integration-proof');
  const baseline = load(project + '/integration');
  const result = verify(proof);
  for (const key of ['sha', 'classes', 'dependencies', 'cost', 'lowerBound', 'gap']) {
    assert.equal(result[key], baseline[key], key);
  }
  assert.equal(result.optimal, true);
  const { cycles, edges, order } = proof;
  assert.throws(() => verify({ ...proof, cycles: [...cycles, cycles[0]] }));
  assert.throws(() => verify({ ...proof, order: [...order, order[0]] }));
  assert.throws(() => verify({ ...proof, edges: [...edges, edges[0]] }));
  assert.throws(() => verify({ ...proof, edges: edges.filter(([a,b]) =>
    a !== cycles[0].at(-1) || b !== cycles[0][0]) }));
  assert.equal(verify({ ...proof, cycles: cycles.slice(1) }).gap, 1);
}

assert.throws(() => verify({ sha: 'a'.repeat(40), order: [], edges: [], cycles: [] }), /Empty class graph/);
const types = ['A', 'B', 'C', 'D'];
const pairs = types.flatMap(from => types.filter(to => to !== from).map(to =>
  ({ from, to, line: 1, path: from + '.java', kind: 'TYPE' })));
for (let mask = 0; mask < 4096; mask++) {
  const graph = integrationOrder({ types, edges: pairs.filter((_, i) => mask & (1 << i)) });
  const check = verify(certify({ ...graph, sha: 'a'.repeat(40) }));
  assert.ok(check.lowerBound <= graph.cost);
  assert.equal(check.cost, graph.cost);
}
console.log('Verified Commons Lang, Gson, corruption checks and 4096 four-class graphs');
import { verifyBenchmark, integrationBenchmarks } from './integration-benchmarks.mjs';
const benchmarks = integrationBenchmarks();
assert.deepEqual(benchmarks.map(b => b.cycles.length), [115, 32]);
for (const b of benchmarks) {
  for (const cycle of b.cycles) {
    assert.equal(cycle.filter((node, i) => node.rank < cycle[(i + 1) % cycle.length].rank).length, 1);
  }
}
assert.throws(() => verifyBenchmark(load('gson/integration-proof'), { ...load('gson/integration'), previousCost: 99 }));
console.log('Recomputed benchmark orders, stage costs and pending edges in every certificate cycle.');
