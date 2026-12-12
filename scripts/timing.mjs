import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { history } from './history.mjs';
import { explainRun } from './queries.mjs';
import { PlanStore } from './plans.mjs';

export function compareTiming({ experimentId, complete, sha, trials }, archive = history()) {
  assert.equal(complete, true, 'Incomplete timing batch');
  assert.equal(trials.length, 4);
  assert.equal(new Set(trials.map(t => t.runId)).size, 4, 'Repeated run');
  const store = new PlanStore();
  const original = trials[0].planId;
  const scheduled = trials[1].planId;
  const { schedule } = store.read(scheduled);
  assert.equal(schedule.parentPlanId, original);
  assert.equal(schedule.strategy, 'ADDITIONAL');
  const contracts = new Map(schedule.evidence.map(e => [e.caseId, e]));
  const outcomes = new Map();
  for (const [i, trial] of trials.entries()) {
    const { runId, steps, planId, totalMs } = trial;
    assert.equal(trial.round, 1 + Math.floor(i / 2));
    assert.equal(planId, [original, scheduled, scheduled, original][i]);
    assert.equal(trial.strategy, planId === original ? 'PLAN' : 'ADDITIONAL');
    const report = explainRun({ runId }, archive);
    assert.equal(report.source.executionId, experimentId + '-' + (i + 1));
    assert.equal(report.sha, sha);
    assert.equal(report.planId, planId);
    assert.equal(report.role, 'TARGET');
    assert.equal(report.dataset, 'surefire');
    const selected = store.execution(planId, sha);
    assert.deepEqual(steps.map(step => step.caseId), selected.map(item => item.caseId));
    assert.equal(steps.length, contracts.size);
    let previous = 0;
    for (const step of steps) {
      const { caseId, revision, test, status, startMs, endMs, junitHash } = step;
      const item = report.cases.find(c => c.caseId === caseId);
      assert.equal(revision, contracts.get(caseId).revision);
      assert.equal(test, contracts.get(caseId).test);
      assert.match(junitHash, /^[a-f0-9]{64}$/);
      assert.deepEqual([item.revision, item.test, item.status, item.fingerprint], [revision, test, status, junitHash]);
      assert.ok(['PASS', 'FAIL'].includes(status));
      if (outcomes.has(caseId)) assert.equal(outcomes.get(caseId), status, 'Verdict changed across trials');
      outcomes.set(caseId, status);
      assert.ok(Number.isSafeInteger(startMs) && Number.isSafeInteger(endMs) &&
        previous <= startMs && startMs < endMs, 'Invalid timing interval');
      previous = endMs;
    }
    assert.ok(Number.isSafeInteger(totalMs) && totalMs >= previous, 'Invalid total');
    const first = steps.findIndex(s => s.status === 'FAIL');
    assert.ok(first >= 0);
    assert.equal(trial.firstFailure, first + 1);
    assert.equal(trial.firstFailureMs, steps[first].endMs);
  }
  const rounds = [1, 2].map(round => {
    const pair = trials.filter(t => t.round === round);
    const before = pair.find(t => t.strategy === 'PLAN');
    const after = pair.find(t => t.strategy === 'ADDITIONAL');
    const describe = trial => ({ runId: trial.runId, planId: trial.planId, firstFailure: trial.firstFailure,
      order: trial.steps.map(step => step.caseId) });
    return { round, original: describe(before), scheduled: describe(after), firstStrategy: pair[0].strategy,
      originalFirstMs: before.firstFailureMs, scheduledFirstMs: after.firstFailureMs,
      firstDeltaMs: after.firstFailureMs - before.firstFailureMs,
      originalTotalMs: before.totalMs, scheduledTotalMs: after.totalMs,
      totalDeltaMs: after.totalMs - before.totalMs };
  });
  return { experimentId, sha, rounds };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  console.log(JSON.stringify(compareTiming(data), null, 2));
}
