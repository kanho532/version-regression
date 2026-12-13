import assert from 'node:assert/strict';
import { integrationOrder } from './integration-order.mjs';
import { compareIntegration } from '../web/integration-diff.js';

const graph = (links, line = 1) => integrationOrder({
  types: ['A', 'B', 'C', 'D'], edges: links.map(([from, to]) => ({ from, to, path: from + '.java', line, kind: 'CALL' }))
});
const pairs = ['AB', 'BA', 'CD', 'DC'];
const base = graph(pairs);
const merged = graph([...pairs, 'AC', 'CA']);
const diff = compareIntegration(base, merged);
assert.deepEqual(diff.entered, []);
assert.deepEqual(diff.exited, []);
assert.deepEqual(diff.previousGroups, [['A', 'B'], ['C', 'D']]);
assert.deepEqual(diff.currentGroups, [['A', 'B', 'C', 'D']]);
assert.deepEqual(compareIntegration(merged, base).currentGroups, diff.previousGroups);
const moved = graph(pairs, 20);
moved.groups.reverse().forEach(g => g.order.reverse());
const unchanged = compareIntegration(base, moved);
for (const k of ['newlyPending', 'noLongerPending', 'currentGroups', 'previousGroups']) assert.deepEqual(unchanged[k], []);
const removed = compareIntegration(base, graph(['AB', 'CD', 'DC']));
assert.deepEqual(removed.exited, ['A', 'B'].map(type => ({ type, presentOnBothSides: true })));
assert.equal(removed.noLongerPending.length, 1);
assert.throws(() => compareIntegration({ ...base, projectId: 'other' }, merged));
console.log('Verified cycle merges, splits, membership, source movement and project isolation.');
