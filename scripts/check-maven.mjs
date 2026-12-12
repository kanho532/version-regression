import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createFixture } from './create-fixture.mjs';
import { PlanStore } from './plans.mjs';
import { explainRun } from './queries.mjs';
import { analyze, git, root } from './runtime.mjs';
import { importReports } from './surefire.mjs';

const repo = createFixture();
const store = new PlanStore();
const catalog = JSON.parse(readFileSync(join(root, 'fixtures', 'catalog.json'), 'utf8'));
const bindings = {
  'TC-ROUND': 'demo.order.CheckoutTest#roundsAfterSum',
  'TC-NORMAL': 'demo.order.CheckoutTest#ordinaryOrder',
};
const batch = randomUUID();
const windows = process.platform === 'win32';
for (const [base, target] of [['defect', 'baseline'], ['baseline', 'defect'], ['defect', 'fixed']]) {
  const analysis = analyze(repo, base, target);
  const draft = store.draft(analysis, catalog);
  const plan = store.confirm(draft.planId);
  const sha = analysis.targetSha;
  const checkout = repo + '-' + target;
  git(repo, 'worktree', 'add', '--quiet', '--detach', checkout, sha);
  assert.equal(git(checkout, 'rev-parse', 'HEAD').trim(), sha);
  assert.equal(git(checkout, 'status', '--porcelain'), '');

  const build = spawnSync(windows ? 'cmd.exe' : 'mvn',
    windows ? ['/d', '/c', 'mvn.cmd -B -ntp test'] : ['-B', '-ntp', 'test'],
    { cwd: checkout, encoding: 'utf8', timeout: 120000, windowsHide: true });
  if (build.error) throw build.error;
  const defect = target === 'defect';
  assert.equal(build.status, defect ? 1 : 0, build.stdout + build.stderr);
  const file = join(checkout, 'target', 'surefire-reports', 'TEST-demo.order.CheckoutTest.xml');
  const input = { planId: plan.planId, sha, executionId: batch + '-' + target, bindings, files: [file] };
  const imported = importReports(input);
  assert.equal(importReports(input).runId, imported.runId);
  assert.equal(imported.status, defect ? 'FAIL' : 'PASS');
  assert.equal(imported.counts.PASS, defect ? 1 : 2);
  assert.equal(imported.unmatched.length, 0);
  const report = explainRun({ runId: imported.runId });
  assert.equal(report.sha, sha);
  const boundary = report.cases.find(item => item.caseId === 'TC-ROUND');
  assert.equal(boundary.test, bindings['TC-ROUND']);
  assert.equal(boundary.status, defect ? 'FAIL' : 'PASS');
  if (defect) assert.match(boundary.error, /0\.09.*0\.10/);
  console.log(target, imported.status, boundary.error ?? '', imported.runId);
}
