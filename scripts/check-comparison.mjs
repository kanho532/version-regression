import assert from 'node:assert/strict';
import { compareReports } from './queries.mjs';

const item = { caseId: 'A', revision: 1, title: 'Checkout', status: 'PASS',
  assertions: [{ field: 'total', expected: 9, actual: 9 }], types: ['Order'] };
const base = { scope: 'project:demo', dataset: 'fixture', cases: [item] };
const report = change => ({ ...base, cases: [{ ...item, ...change }] });
const failed = report({ status: 'FAIL', assertions: [{ field: 'total', expected: 9, actual: 10 }] });
assert.equal(compareReports(base, failed).counts.NEW_FAILURE, 1);
assert.equal(compareReports(failed, failed).counts.PERSISTENT_FAILURE, 1);
assert.equal(compareReports(failed, base).counts.FIXED, 1);
assert.equal(compareReports(base, base).counts.STABLE_PASS, 1);
for (const status of ['ERROR', 'SKIPPED', 'MISSING', 'NOT_SELECTED']) {
  assert.equal(compareReports(failed, report({ status })).cases[0].reason, 'NO_VERDICT');
}
for (const change of [{ revision: 2 }, { types: ['Other'] }, { test: 'Suite#other' },
  { assertions: [{ field: 'total', expected: 10, actual: 10 }] }]) {
  assert.equal(compareReports(failed, report(change)).counts.UNCOMPARABLE, 1);
}
assert.equal(compareReports(base, report({ caseId: 'B' })).counts.UNCOMPARABLE, 2);
assert.throws(() => compareReports(base, { ...failed, scope: 'project:other' }));
assert.throws(() => compareReports(base, { ...failed, dataset: 'surefire' }));
console.log('Verified result transitions, missing verdicts and changed contracts.');
