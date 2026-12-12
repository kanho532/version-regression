import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFileSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { createFixture } from './create-fixture.mjs';
import { PlanStore } from './plans.mjs';
import { explainRun } from './queries.mjs';
import { analyze, git, java, root, run, writeJson } from './runtime.mjs';
import { importIsolated } from './surefire.mjs';

const repo = createFixture();
const store = new PlanStore();
const catalog = JSON.parse(readFileSync(join(root, 'fixtures/catalog.json'), 'utf8'));
const analysis = analyze(repo, 'baseline', 'defect');
const draft = store.draft(analysis, catalog);
const plan = store.confirm(draft.planId, [{ caseId: 'TC-STOCK', selected: true, reason: '库存作为未命中变更行的对照' }]);
const sha = analysis.targetSha;
const checkout = repo + '-isolated';
git(repo, 'worktree', 'add', '--quiet', '--detach', checkout, sha);
assert.equal(git(checkout, 'rev-parse', 'HEAD').trim(), sha);
const tools = join(root, '.local', 'tools');
copyFileSync(join(tools, 'org.jacoco.agent-0.8.13-runtime.jar'), join(checkout, 'agent.jar'));
const pairs = [];
for (const [caseId, method] of [['TC-ROUND', 'roundsAfterSum'], ['TC-NORMAL', 'ordinaryOrder'], ['TC-STOCK', 'availableStock']]) {
  const test = 'demo.order.CheckoutTest#' + method;
  const args = ['-B', '-ntp', 'test', '-Dtest=' + test, '-DargLine=-javaagent:agent.jar'];
  const windows = process.platform === 'win32';
  const build = spawnSync(windows ? 'cmd.exe' : 'mvn',
    windows ? ['/d', '/c', 'mvn.cmd ' + args.join(' ')] : args,
    { cwd: checkout, encoding: 'utf8', timeout: 120000, windowsHide: true });
  if (build.error) throw build.error;
  assert.equal(build.status, caseId === 'TC-ROUND' ? 1 : 0, build.stdout + build.stderr);
  const junit = join(checkout, caseId + '-junit.xml');
  const jacoco = join(checkout, caseId + '-jacoco.xml');
  renameSync(join(checkout, 'target/surefire-reports/TEST-demo.order.CheckoutTest.xml'), junit);
  const exec = join(checkout, caseId + '.exec');
  renameSync(join(checkout, 'jacoco.exec'), exec);
  run(java, ['-jar', join(tools, 'org.jacoco.cli-0.8.13-nodeps.jar'), 'report', exec,
    '--classfiles', 'target/classes', '--xml', jacoco], { cwd: checkout });
  pairs.push({ caseId, test, junit, jacoco });
}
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
  assert.equal(item.coverage.total, 2);
  assert.equal(item.coverage.hit, item.caseId === 'TC-STOCK' ? 0 : 2);
  console.log(item.caseId, item.status, item.coverage.hit, '/', item.coverage.total);
}
console.log(checkout, imported.runId);
