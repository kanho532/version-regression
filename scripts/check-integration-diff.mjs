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

const oneWay = graph(['AB'], 10);
const loop = graph(['AB', 'BA'], 20);
const change = compareIntegration(oneWay, loop);
assert.deepEqual(change.addedLinks.map(e => e.from + e.to), ['BA']);
assert.deepEqual(change.removedLinks, []);
const [pending] = change.newlyPending;
assert.equal(pending.cause, 'ORDER_REVERSED');
assert.equal(pending.before.line, 10);
assert.equal(pending.after.line, 20);
assert.ok(pending.before.fromRank > pending.before.toRank);
assert.ok(pending.after.fromRank < pending.after.toRank);
assert.equal(compareIntegration(loop, oneWay).noLongerPending[0].cause, 'ORDER_REVERSED');
assert.equal(compareIntegration(graph([]), loop).newlyPending[0].cause, 'TARGET_ONLY');
assert.equal(compareIntegration(loop, graph([])).noLongerPending[0].cause, 'BASE_ONLY');
assert.deepEqual(compareIntegration(oneWay, graph(['AB'], 50)).addedLinks, []);
console.log('Verified structural changes and relative order reversals independently.');
