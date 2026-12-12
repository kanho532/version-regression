import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFileSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { createFixture } from './create-fixture.mjs';
import { PlanStore } from './plans.mjs';
import { explainRun } from './queries.mjs';
import { analyze, git, java, root, run, writeJson } from './runtime.mjs';
import { schedule } from './baseline-order.mjs';
import { parseReport, importIsolated } from './surefire.mjs';

const measured = process.argv.includes('--measure');
const repo = createFixture();
const store = new PlanStore();
const catalog = JSON.parse(readFileSync(join(root, 'fixtures/catalog.json'), 'utf8'));
const analysis = analyze(repo, 'baseline', 'defect');
const prospective = measured || process.argv.includes('--baseline');
if (prospective) catalog.cases.unshift(catalog.cases.pop());
const draft = store.draft(analysis, catalog);
const original = store.confirm(draft.planId, [{ caseId: 'TC-STOCK', selected: true, reason: '库存作为未命中变更行的对照' }]);
function execute(sha, selected, suffix) {
  const checkout = repo + (suffix ?? (sha === analysis.baseSha ? '-before' : '-isolated'));
  git(repo, 'worktree', 'add', '--quiet', '--detach', checkout, sha);
  assert.equal(git(checkout, 'rev-parse', 'HEAD').trim(), sha);
  const tools = join(root, '.local', 'tools');
  copyFileSync(join(tools, 'org.jacoco.agent-0.8.13-runtime.jar'), join(checkout, 'agent.jar'));
  const pairs = [];
  const steps = [];
  const methods = { 'TC-ROUND': 'roundsAfterSum', 'TC-NORMAL': 'ordinaryOrder', 'TC-STOCK': 'availableStock' };
  const started = performance.now();
  for (const { caseId, revision } of selected) {
    const method = methods[caseId];
    assert.ok(method);
    const test = 'demo.order.CheckoutTest#' + method;
    const args = ['-B', '-ntp', 'test', '-Dtest=' + test, '-DargLine=-javaagent:agent.jar'];
    const windows = process.platform === 'win32';
    const launched = performance.now();
    const build = spawnSync(windows ? 'cmd.exe' : 'mvn',
      windows ? ['/d', '/c', 'mvn.cmd ' + args.join(' ')] : args,
      { cwd: checkout, encoding: 'utf8', timeout: 120000, windowsHide: true });
    const finished = performance.now();
    if (build.error) throw build.error;
    assert.equal(build.status, sha === analysis.targetSha && caseId === 'TC-ROUND' ? 1 : 0, build.stdout + build.stderr);
    const junit = join(checkout, caseId + '-junit.xml');
    const jacoco = join(checkout, caseId + '-jacoco.xml');
    renameSync(join(checkout, 'target/surefire-reports/TEST-demo.order.CheckoutTest.xml'), junit);
    const records = parseReport(readFileSync(junit, 'utf8'));
    assert.equal(records.length, 1);
    assert.equal(records[0].test, test);
    assert.equal(records[0].status, build.status === 1 ? 'FAIL' : 'PASS');
    steps.push({ caseId, revision, test, status: records[0].status,
      startMs: Math.round(launched - started), endMs: Math.round(finished - started) });
    const exec = join(checkout, caseId + '.exec');
    renameSync(join(checkout, 'jacoco.exec'), exec);
    run(java, ['-jar', join(tools, 'org.jacoco.cli-0.8.13-nodeps.jar'), 'report', exec,
      '--classfiles', 'target/classes', '--xml', jacoco], { cwd: checkout });
    pairs.push({ caseId, revision, test, junit, jacoco });
  }
  return { checkout, pairs, steps, totalMs: Math.round(performance.now() - started) };
}

let plan = original;
if (prospective) {
  const base = execute(analysis.baseSha, original.items.filter(i => i.selected));
  const file = join(base.checkout, 'baseline.json');
  writeJson(file, { sha: analysis.baseSha, pairs: base.pairs });
  console.log('Baseline manifest:', file, 'original plan:', original.planId);
  plan = schedule(store, original.planId, file);
  assert.deepEqual(plan.schedule.steps.map(s => s.caseId), ['TC-ROUND', 'TC-STOCK', 'TC-NORMAL']);
  assert.equal(original.items[0].caseId, 'TC-STOCK');
  console.log('Frozen before target execution:', plan.planId, plan.schedule.steps);
}
const sha = analysis.targetSha;
if (measured) {
  const trials = [];
  const experimentId = randomUUID();
  const file = join(repo, 'timing.json');
  for (const [index, current] of [original, plan, plan, original].entries()) {
    const selected = store.execution(current.planId, sha);
    const { checkout, pairs, steps, totalMs } = execute(sha, selected, '-trial-' + (index + 1));
    const executionId = experimentId + '-' + (index + 1);
    const manifest = { planId: current.planId, sha, executionId, pairs };
    writeJson(join(checkout, 'manifest.json'), manifest);
    const { runId } = importIsolated(manifest);
    const report = explainRun({ runId });
    assert.deepEqual(steps.map(s => s.caseId), selected.map(s => s.caseId));
    for (const step of steps) {
      const item = report.cases.find(c => c.caseId === step.caseId);
      assert.equal(item.status, step.status);
      assert.equal(item.test, step.test);
      step.junitHash = item.fingerprint;
    }
    const failed = steps.findIndex(step => step.status === 'FAIL');
    assert.equal(failed, current === original ? 1 : 0);
    const trial = { round: 1 + Math.floor(index / 2), strategy: current.schedule?.strategy ?? 'PLAN',
      planId: current.planId, runId, totalMs, firstFailure: failed + 1, firstFailureMs: steps[failed].endMs, steps };
    trials.push(trial);
    writeJson(file, { experimentId, sha, trials, complete: trials.length === 4 });
    console.log(trial.strategy, runId, 'first failure ms', trial.firstFailureMs, 'total ms', totalMs);
  }
  console.log('Measured trials:', file);
} else {
  const { checkout, pairs } = execute(sha, store.execution(plan.planId, sha));
  if (prospective) assert.deepEqual(pairs.map(p => p.caseId), plan.schedule.steps.map(s => s.caseId));
  const manifest = { planId: plan.planId, sha, executionId: randomUUID(), pairs };
  writeJson(join(checkout, 'manifest.json'), manifest);
  const imported = importIsolated(manifest);
  assert.equal(importIsolated({ ...manifest, pairs: [...pairs].reverse() }).runId, imported.runId);
  assert.throws(() => importIsolated({ ...manifest, pairs: [pairs[0], pairs[0]] }), /Duplicate/);
  assert.throws(() => importIsolated({ ...manifest, pairs: [{ ...pairs[0], junit: pairs[1].junit }] }), /matching/);
  assert.throws(() => importIsolated({ ...manifest, pairs: [{ ...pairs[0], jacoco: pairs[2].jacoco }, ...pairs.slice(1)] }), /already used/);
  const report = explainRun({ runId: imported.runId });
  assert.equal(report.coverage, undefined);
  assert.equal(report.source.isolated.length, 3);
  for (const item of report.cases) {
    assert.equal(item.status, item.caseId === 'TC-ROUND' ? 'FAIL' : 'PASS');
    if (prospective) assert.equal(item.baselineComparison.outcome,
      item.caseId === 'TC-ROUND' ? 'NEW_FAILURE' : 'STABLE_PASS');
    assert.equal(item.coverage.total, 2);
    assert.equal(item.coverage.hit, item.caseId === 'TC-STOCK' ? 0 : 2);
    console.log(item.caseId, item.status, item.coverage.hit, '/', item.coverage.total);
  }
  console.log(checkout, imported.runId);
}
