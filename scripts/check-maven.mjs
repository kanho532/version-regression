import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createFixture } from './create-fixture.mjs';
import { PlanStore } from './plans.mjs';
import { explainRun } from './queries.mjs';
import { analyze, git, root, writeJson, java, run } from './runtime.mjs';
import { evaluate } from './experiment.mjs';
import { importReports } from './surefire.mjs';

const repo = createFixture();
const store = new PlanStore();
const catalog = JSON.parse(readFileSync(join(root, 'fixtures', 'catalog.json'), 'utf8'));
const bindings = {
  'TC-ROUND': 'demo.order.CheckoutTest#roundsAfterSum',
  'TC-NORMAL': 'demo.order.CheckoutTest#ordinaryOrder',
  'TC-STOCK': 'demo.order.CheckoutTest#availableStock',
};
const runs = [];
const comparisons = [];
const batch = randomUUID();
const windows = process.platform === 'win32';
const coverage = process.argv.includes('--coverage');
const tools = join(root, '.local', 'tools');
for (const [base, target] of [['defect', 'baseline'], ['baseline', 'defect'], ['defect', 'fixed']]) {
  const analysis = analyze(repo, base, target);
  const draft = store.draft(analysis, catalog);
  const plan = store.confirm(draft.planId, draft.items.filter(item => !item.selected)
    .map(({ caseId }) => ({ caseId, selected: true, reason: '全量执行以检查各策略漏掉的失败用例' })));
  const sha = analysis.targetSha;
  const checkout = repo + '-' + target;
  git(repo, 'worktree', 'add', '--quiet', '--detach', checkout, sha);
  assert.equal(git(checkout, 'rev-parse', 'HEAD').trim(), sha);
  assert.equal(git(checkout, 'status', '--porcelain'), '');

  if (coverage) {
    const { copyFileSync } = await import('node:fs');
    copyFileSync(join(tools, 'org.jacoco.agent-0.8.13-runtime.jar'), join(checkout, 'agent.jar'));
  }
  const args = ['-B', '-ntp', 'test'];
  if (coverage) args.push('-DargLine=-javaagent:agent.jar');
  const build = spawnSync(windows ? 'cmd.exe' : 'mvn',
    windows ? ['/d', '/c', 'mvn.cmd ' + args.join(' ')] : args,
    { cwd: checkout, encoding: 'utf8', timeout: 120000, windowsHide: true });
  if (build.error) throw build.error;
  const defect = target === 'defect';
  assert.equal(build.status, defect ? 1 : 0, build.stdout + build.stderr);
  const file = join(checkout, 'target', 'surefire-reports', 'TEST-demo.order.CheckoutTest.xml');
  const input = { planId: plan.planId, sha, executionId: batch + '-' + target, bindings, files: [file] };
  if (coverage) {
    input.coverageFile = join(checkout, 'target', 'jacoco.xml');
    run(java, ['-jar', join(tools, 'org.jacoco.cli-0.8.13-nodeps.jar'), 'report', 'jacoco.exec',
      '--classfiles', 'target/classes', '--xml', input.coverageFile], { cwd: checkout });
  }
  const imported = importReports(input);
  assert.equal(importReports(input).runId, imported.runId);
  assert.equal(imported.status, defect ? 'FAIL' : 'PASS');
  assert.equal(imported.counts.PASS, defect ? 2 : 3);
  assert.equal(imported.unmatched.length, 0);
  const report = explainRun({ runId: imported.runId });
  if (coverage) {
    assert.deepEqual(report.coverage, imported.coverage);
    assert.equal(report.coverage.missingFiles, 0);
    assert.ok(report.coverage.hit > 0);
    console.log(target, 'changed lines hit', report.coverage.hit, '/', report.coverage.total);
  }
  assert.equal(report.sha, sha);
  const boundary = report.cases.find(item => item.caseId === 'TC-ROUND');
  assert.equal(boundary.test, bindings['TC-ROUND']);
  assert.equal(boundary.status, defect ? 'FAIL' : 'PASS');
  if (defect) assert.match(boundary.error, /0\.09.*0\.10/);
  const previous = runs.at(-1);
  const current = { target, sha, runId: imported.runId,
    statuses: Object.fromEntries(report.cases.map(c => [c.caseId, c.status])) };
  runs.push(current);
  if (previous) {
    assert.equal(previous.sha, analysis.baseSha);
    const ids = catalog.cases.map(c => c.id);
    const regressions = ids.filter(id => previous.statuses[id] === 'PASS' && current.statuses[id] === 'FAIL');
    const repaired = ids.filter(id => previous.statuses[id] === 'FAIL' && current.statuses[id] === 'PASS');
    const rows = evaluate(analysis, ids, regressions);
    assert.deepEqual(regressions, defect ? ['TC-ROUND'] : []);
    assert.deepEqual(repaired, defect ? [] : ['TC-ROUND']);
    assert.equal(rows.find(r => r.strategy === 'dual1').recall, defect ? 0 : null);
    assert.equal(rows.find(r => r.strategy === 'dual2').recall, defect ? 1 : null);
    comparisons.push({ baseRun: previous.runId, targetRun: current.runId, regressions, repaired, rows });
  }
  console.log(target, imported.status, boundary.error ?? '', imported.runId);
}
const directory = join(root, '.local', 'experiments', 'junit-' + batch);
mkdirSync(directory, { recursive: true });
writeJson(join(directory, 'execution.json'), { runs, comparisons });
console.log('Full-suite evidence:', directory);
console.log('Web import test worktree:', repo + '-defect');
