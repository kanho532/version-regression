import assert from 'node:assert/strict';
import { compareReports, summarizeRepeats } from './queries.mjs';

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

const anchor = { ...base, sha: 'a'.repeat(40), runId: 'one' };
const sample = (id, change) => ({ ...anchor, ...report(change), runId: id });
const repeated = summarizeRepeats(anchor, [
  anchor, sample('two', failed.cases[0]), sample('two', {}), sample('three', { revision: 2 }),
  sample('four', { status: 'ERROR' }), sample('five', { caseId: 'B' }),
  sample('six', { assertions: [] }), { ...anchor, runId: 'different', sha: 'b'.repeat(40) },
  { ...anchor, runId: 'external', dataset: 'surefire' }, { ...anchor, runId: 'other', scope: 'other' }
]);
assert.equal(repeated.runs.length, 6);
const [row] = repeated.cases;
assert.deepEqual([row.pattern, row.pass, row.fail, row.excluded], ['MIXED', 1, 1, 4]);
assert.deepEqual(row.observations.slice(2).map(o => o.reason),
  ['REVISION_CHANGED', 'NO_VERDICT', 'CATALOG_CHANGED', 'CONTRACT_CHANGED']);
assert.equal(summarizeRepeats(anchor, []).cases[0].pattern, 'INSUFFICIENT');
assert.throws(() => summarizeRepeats(anchor, [], 'B'));
console.log('Verified mixed repeat outcomes, scope isolation, duplicate IDs and exclusions.');

const sure = (runId, local = false, revision = 1) => ({
  ...anchor, runId, recordedAt: '2026-12-12T00:00:00Z', dataset: 'surefire',
  source: { versionSource: local ? 'LOCAL_MAVEN' : 'USER_DECLARED' },
  cases: [{ ...item, revision, fingerprint: 'a'.repeat(64) }]
});
const input = [sure('copy'), sure('local2', true), sure('local1', true), sure('old', false, 2)];
const local = summarizeRepeats(sure('anchor'), input).cases[0];
assert.deepEqual([local.pass, local.excluded, local.pattern], [2, 3, 'ALL_PASS']);
assert.equal(local.observations.find(o => o.runId === 'old').reason, 'REVISION_CHANGED');
assert.deepEqual(local.observations.filter(o => o.reason === 'DUPLICATE_REPORT').map(o => o.duplicateOf),
  ['local1', 'local1']);
const external = summarizeRepeats(sure('copy'), [sure('anchor')]).cases[0];
assert.equal(external.pattern, 'INSUFFICIENT');
assert.equal(external.observations[0].duplicateOf, 'anchor');
assert.equal(summarizeRepeats(sure('anchor'), [sure('copy')]).cases[0].observations[1].duplicateOf, 'anchor');
console.log('Verified per-case report deduplication, local execution precedence and stable tie breaking.');
