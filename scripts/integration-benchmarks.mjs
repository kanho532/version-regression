import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { integrationOrder } from './integration-order.mjs';
import { verify } from './integration-proof.mjs';

export function verifyBenchmark(proof, baseline) {
  const certificate = verify(proof);
  assert.ok(certificate.optimal);
  const { order, edges, cycles } = proof;
  const result = integrationOrder({ sha: proof.sha, types: order,
    edges: edges.map(([from, to]) => ({ from: order[from], to: order[to] })) });
  assert.deepEqual(result.groups.flatMap(group => group.order), order);
  for (const key of ['sha', 'classes', 'dependencies', 'cycles', 'lexicalCost', 'previousCost',
    'insertionCost', 'cost', 'lowerBound', 'gap']) assert.equal(result[key], baseline[key], key);
  return {
    ...certificate, lexicalCost: result.lexicalCost, previousCost: result.previousCost,
    insertionCost: result.insertionCost, cyclicGroups: result.cycles, diagnostics: baseline.diagnostics,
    cycles: cycles.map(nodes => nodes.map(i => ({ rank: i + 1, type: order[i] })))
  };
}

export function integrationBenchmarks({ includeGraph = false } = {}) {
  return ['commons-lang', 'gson'].map(project => {
    const load = name => JSON.parse(readFileSync(new URL('../fixtures/' + project + '/' + name + '.json', import.meta.url)));
    const proof = load('integration-proof');
    const result = { project, ...verifyBenchmark(proof, load('integration')) };
    if (includeGraph) {
      const graph = proof.order.map(type => ({ type, targets: [] }));
      for (const [from, to] of proof.edges) graph[from].targets.push(to + 1);
      result.graph = graph;
    }
    return result;
  });
}
