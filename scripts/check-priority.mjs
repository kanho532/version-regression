import assert from 'node:assert/strict';
import { replayCoverage } from './priority.mjs';

function sample(caseId, hits, status = 'PASS') {
  return { caseId, selected: true, status, coverage: { missingFiles: 0, changes: [
    { path: 'A.java', lines: [1, 2, 3].map(line => ({ line, covered: +hits.includes(line), missed: +!hits.includes(line) })) },
    { path: 'B.java', lines: [{ line: 1, covered: +hits.includes(4), missed: +!hits.includes(4) }] }
  ] } };
}
const cases = [sample('A', [1, 2]), sample('B', [1, 2, 3]), sample('C', [4], 'FAIL')];
const result = replayCoverage(cases);
const sequence = r => r.orders.map(o => o.steps.map(s => s.caseId).join(''));
assert.deepEqual(sequence(result), ['ABC', 'BAC', 'BCA']);
assert.deepEqual(result.orders.map(o => o.firstFailure), [3, 3, 2]);
assert.equal(result.orders[2].meanPrefixCoverage, 11 / 12);
assert.deepEqual(result.orders[2].steps.map(s => s.added), [3, 1, 0]);
assert.deepEqual(sequence(replayCoverage(cases.map(c => ({ ...c, status: c.status === 'FAIL' ? 'PASS' : 'FAIL' })))), sequence(result));
assert.deepEqual(sequence(replayCoverage([...cases, { selected: false }])), sequence(result));
assert.ok(replayCoverage([...cases, { selected: true }]).unavailable);
const incompatible = sample('D', []);
incompatible.coverage.changes[0].lines[0].missed++;
assert.ok(replayCoverage([...cases, incompatible]).unavailable);
assert.equal(replayCoverage([...cases, sample('D', [], 'ERROR')]).orders[0].firstFailure, null);
assert.equal(replayCoverage([sample('A', [])]).orders[0].firstFailure, null);
assert.equal(replayCoverage([{ selected: true }]), null);
const tie = replayCoverage([sample('X', [1]), sample('Y', [1, 2]), sample('Z', [3]), sample('W', [4])]);
assert.deepEqual(sequence(tie), ['XYZW', 'YXZW', 'YZWX']);
console.log('Verified priority ties, overlap, file identity, incompatible coverage and verdict independence.');
