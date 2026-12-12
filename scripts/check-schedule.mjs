import { explainSchedule } from './queries.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { schedule } from './baseline-order.mjs';
import { importDocuments } from './surefire.mjs';
import { PlanStore } from './plans.mjs';
import { writeJson } from './runtime.mjs';

const dir = mkdtempSync(join(tmpdir(), 'schedule-'));
const store = new PlanStore(dir);
const cases = ['A', 'B'].map(id => ({ id, title: id, revision: 1, types: [id] }));
const analysis = { baseSha: 'a'.repeat(40), targetSha: 'b'.repeat(40),
  recommendations: cases.map(c => ({ ...c, caseId: c.id })),
  files: [{ oldPath: 'src/main/java/Old.java', newPath: 'src/main/java/New.java',
    edits: [{ oldStart: 7, oldEndExclusive: 8, newStart: 20, newEndExclusive: 21 }] }] };
const draft = store.draft(analysis, { cases });
const plan = store.confirm(draft.planId);
const pairs = cases.map(({ id, revision }) => {
  const junit = id + '.xml';
  const jacoco = id + '-coverage.xml';
  writeFileSync(join(dir, junit), '<testsuite><testcase classname="Suite" name="' + id + '"/></testsuite>');
  const counts = id === 'A' ? 'mi="1" ci="0"' : 'mi="0" ci="1"';
  writeFileSync(join(dir, jacoco), '<report><package name=""><sourcefile name="Old.java"><line nr="7" ' +
    counts + '/></sourcefile></package></report>');
  return { caseId: id, revision, test: 'Suite#' + id, junit, jacoco };
});
const file = join(dir, 'baseline.json');
function order(input = pairs, sha = analysis.baseSha) {
  writeJson(file, { sha, pairs: input });
  return schedule(store, plan.planId, file);
}
const ordered = order();
assert.deepEqual(store.execution(ordered.planId, analysis.targetSha).map(i => i.caseId), ['B', 'A']);
assert.equal(order([...pairs].reverse()).planId, ordered.planId);
assert.equal(store.read(plan.planId).items[0].caseId, 'A');
assert.throws(() => importDocuments({ planId: ordered.planId, sha: analysis.targetSha,
  executionId: 'changed-method', bindings: { A: 'Suite#other' }, documents: [] }, { store }), /method mismatch/);
assert.throws(() => order(pairs, analysis.targetSha), /baseline SHA/);
assert.throws(() => order([pairs[0]]), /one baseline/);
assert.throws(() => order([{ ...pairs[0], revision: 2 }, pairs[1]]), /stale/);
assert.throws(() => schedule(store, draft.planId, file), /confirmation/);
const args = { planId: ordered.planId, runId: 'example/target' };
function replay(status, overrides = {}) {
  return explainSchedule(args, store, () => ({
    planId: ordered.planId, sha: analysis.targetSha, role: 'TARGET',
    cases: [{ caseId: 'A', status: 'PASS' }, { caseId: 'B', status }], ...overrides
  }));
}
for (const status of ['MISSING', 'ERROR', 'SKIPPED']) {
  const { replay: summary } = replay(status);
  assert.equal(summary.complete, false);
  assert.equal(summary.scheduledFirstFailure, null);
  assert.equal(summary.originalFirstFailure, null);
}
const casesFor = (a, b) => [{ caseId: 'A', status: a, revision: 1, test: 'Suite#A' },
  { caseId: 'B', status: b, revision: 1, test: 'Suite#B' }];
const compare = (a, b) => replay(b, { dataset: 'surefire', cases: casesFor(a, b) });
const fresh = compare('PASS', 'FAIL');
assert.equal(fresh.replay.scheduledFirstNewFailure, 1);
assert.equal(fresh.replay.originalFirstNewFailure, 2);
assert.equal(fresh.rows[1].comparison.outcome, 'STABLE_PASS');
assert.equal(compare('MISSING', 'FAIL').replay.scheduledFirstNewFailure, null);
assert.equal(replay('FAIL').rows[0].comparison.reason, 'DIFFERENT_EXECUTOR');
writeFileSync(join(dir, 'B.xml'), '<testsuite><testcase classname="Suite" name="B"><failure/></testcase></testsuite>');
const failed = order();
const previousId = args.planId;
args.planId = failed.planId;
const changed = status => replay(status, { planId: failed.planId, dataset: 'surefire', cases: casesFor('FAIL', status) });
assert.equal(changed('PASS').rows[0].comparison.outcome, 'FIXED');
assert.equal(changed('FAIL').rows[0].comparison.outcome, 'PERSISTENT_FAILURE');
assert.equal(changed('FAIL').replay.scheduledFirstFailure, 1);
assert.equal(changed('FAIL').replay.scheduledFirstNewFailure, 2);
args.planId = previousId;
const passing = replay('PASS');
assert.equal(passing.replay.complete, true);
assert.equal(passing.replay.scheduledFirstFailure, null);
assert.equal(passing.rows[0].baseline.added, 1);
assert.equal(passing.rows[0].originalPosition, 2);
assert.throws(() => replay('FAIL', { planId: plan.planId }), /不匹配/);
assert.throws(() => replay('FAIL', { sha: analysis.baseSha }), /不匹配/);
assert.throws(() => replay('FAIL', { role: 'BASE' }), /不匹配/);
console.log('Verified baseline coordinates, revision checks, identity and immutable scheduled order.');

function snapshot(hash) {
  return { methods: cases.map(item => ({ test: 'Suite#' + item.id, path: 'Suite.java', unitHash: 's', methodHash: item.id })),
    sources: { 'Suite.java': { hash: 's', references: ['Rules.java'] }, 'Rules.java': { hash, references: [] } } };
}
const linked = store.confirm(store.draft({ ...analysis, baseTests: snapshot('old'), targetTests: snapshot('new') }, { cases }).planId);
writeJson(file, { sha: analysis.baseSha, pairs });
const frozen = schedule(store, linked.planId, file);
const inspected = explainSchedule({ planId: frozen.planId, caseId: 'A' }, store);
assert.equal(inspected.rows[0].baseline.sourceCheck, 'TEST_DEPENDENCY_CHANGED');
assert.deepEqual(inspected.rows[0].baseline.dependencyPaths, [{ file: 'Rules.java',
  base: ['Suite.java', 'Rules.java'], target: ['Suite.java', 'Rules.java'] }]);
