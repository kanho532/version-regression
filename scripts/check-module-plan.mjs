import { schedule } from './baseline-order.mjs';
import { explainRun } from './queries.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createFixture } from './create-fixture.mjs';
import { git, writeJson } from './runtime.mjs';
import { analyzeVersions, draftPlan, sourceDiff, discoverTests, junitDiff } from './analysis-service.mjs';
import { executionOptions } from './execution-service.mjs';
import { PlanStore } from './plans.mjs';
import { executeMaven } from './maven-plan.mjs';

const repo = createFixture();
const module = 'libs/order';
function snapshot(tag) {
  for (const path of git(repo, 'ls-tree', '-rz', '--name-only', tag, '--', 'src', 'pom.xml').split('\0').filter(Boolean)) {
    const file = join(repo, module, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, git(repo, 'show', tag + ':' + path));
  }
  git(repo, 'add', module);
  git(repo, 'commit', '-m', 'Import module ' + tag);
  return git(repo, 'rev-parse', 'HEAD').trim();
}
const base = snapshot('baseline');
const target = snapshot('defect');
process.env.REGRESSION_PROJECTS = join(repo, 'registry.json');
writeJson(process.env.REGRESSION_PROJECTS, [{ id: 'order', repo, catalog: 'fixtures/catalog.json', orderFixtureCommits: [target] }]);
const analysis = await analyzeVersions({ projectId: 'order', base, target, module });
assert.equal(analysis.module, module);
assert.match((await sourceDiff(analysis.analysisId, 0)).patch, /libs\/order\/src\/main\/java/);
const store = new PlanStore();
const plan = store.confirm(draftPlan(analysis).planId);
assert.equal(store.read(plan.planId).analysis.module, module);
assert.equal((await executionOptions(plan)).registered, false);
const tests = await discoverTests(plan);
assert.equal(tests.methods.length, 3);
const rows = ['roundsAfterSum', 'ordinaryOrder'].map((name, i) => ({
  caseId: i ? 'TC-NORMAL' : 'TC-ROUND', revision: 1, test: 'demo.order.CheckoutTest#' + name
}));
const diff = await junitDiff({ planId: plan.planId, test: rows[0].test });
assert.ok(diff.paths[0].startsWith(module + '/src/test/java/'));
const baseline = await executeMaven(plan.planId, rows, base, { baseline: true });
assert.deepEqual(baseline.verdicts, ['PASS', 'PASS']);
const ordered = schedule(store, plan.planId, baseline.file);
assert.equal(ordered.analysis.module, module);
assert.equal(ordered.schedule.steps.length, 2);
const result = await executeMaven(ordered.planId, rows, target, { coverage: true });
const failure = explainRun(result).cases.find(c => c.caseId === 'TC-ROUND');
assert.equal(failure.status, 'FAIL');
assert.ok(failure.coverage.hit > 0);
assert.ok(failure.coverage.changes.some(c => c.reported && c.path === module + '/src/main/java/demo/order/DiscountPolicy.java'));
assert.equal(result.counts.FAIL, 1);
assert.equal(result.counts.PASS, 1);
assert.equal(JSON.parse(readFileSync(join(result.directory, 'request.json'))).module, module);
console.log('Verified module plan, source evidence, isolated Maven run and real rounding failure.', result.runId);
