import { history } from './history.mjs';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createFixture } from './create-fixture.mjs';
import { analyze, git, root, writeJson } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { discoverTests } from './analysis-service.mjs';
import { compareReports, explainRun, explainSchedule } from './queries.mjs';
import { prepareSchedule, saveSchedule } from './baseline-order.mjs';
import { importDocuments } from './surefire.mjs';
import { sourceCheck, testIndex } from './test-source.mjs';

const repo = createFixture();
git(repo, 'checkout', '--detach', 'defect');
const path = join(repo, 'src/test/java/demo/order/CheckoutTest.java');
const original = readFileSync(path, 'utf8');
const commit = text => {
  writeFileSync(path, text);
  git(repo, 'add', 'src/test/java');
  git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'Modify test source');
  return analyze(repo, 'baseline', 'HEAD');
};
const formatting = commit(original.replace('void roundsAfterSum()', '// comment\n    void   roundsAfterSum( )'));
const test = 'demo.order.CheckoutTest#roundsAfterSum';
const before = testIndex(formatting.baseTests).get(test);
assert.equal(sourceCheck(before, testIndex(formatting.targetTests).get(test)), 'UNCHANGED');
assert.equal(sourceCheck(before, null), 'TEST_SOURCE_UNKNOWN');
assert.equal(testIndex({ methods: [before, before] }).get(test), null);
const changed = commit(original.replace('0.09', '0.11'));
const projectId = 'source-check';
process.env.REGRESSION_PROJECTS = join(repo, 'projects.json');
writeJson(process.env.REGRESSION_PROJECTS, [{ id: projectId, repo, catalog: 'fixtures/catalog.json' }]);
const store = new PlanStore();
const catalog = JSON.parse(readFileSync(join(root, 'fixtures/catalog.json')));
const draft = store.draft({ ...changed, projectId }, catalog);
const plan = store.confirm(draft.planId);
const discovered = await discoverTests(plan);
assert.equal(discovered.methods.find(m => m.test === test).sourceCheck, 'TEST_METHOD_CHANGED');
assert.equal(discovered.methods.find(m => m.test.endsWith('#ordinaryOrder')).sourceCheck, 'TEST_CONTEXT_CHANGED');
const xml = (method, body = '') => Buffer.from('<testsuite><testcase classname="demo.order.CheckoutTest" name="' +
  method + '">' + body + '</testcase></testsuite>');
const jacoco = Buffer.from('<report><package name="demo/order"><sourcefile name="DiscountPolicy.java">' +
  '<line nr="9" mi="0" ci="1"/></sourcefile></package></report>');
const pairs = ['roundsAfterSum', 'ordinaryOrder'].map((method, i) => ({
  caseId: i ? 'TC-NORMAL' : 'TC-ROUND', revision: 1, test: 'demo.order.CheckoutTest#' + method,
  junit: xml(method), jacoco
}));
const prepared = prepareSchedule(store, plan.planId, { sha: changed.baseSha, pairs }, bytes => bytes);
const ordered = saveSchedule(store, prepared, 'TOTAL');
const directory = join(repo, 'synthetic-runs');
const result = importDocuments({ planId: ordered.planId, sha: changed.targetSha, executionId: 'source-check',
  bindings: Object.fromEntries(pairs.map(p => [p.caseId, p.test])),
  documents: [xml('roundsAfterSum', '<failure/>'), xml('ordinaryOrder')] }, { directory });
const report = explainRun(result, history({ directory }));
assert.equal(report.status, 'FAIL');
const item = report.cases.find(c => c.caseId === 'TC-ROUND');
assert.equal(item.baselineComparison.reason, 'TEST_METHOD_CHANGED');
const { replay } = explainSchedule({ planId: ordered.planId, runId: result.runId }, store, () => report);
assert.equal(replay.comparable, false);
assert.equal(replay.scheduledFirstNewFailure, null);
assert.equal(replay.observedFailures, 1);
const comparison = compareReports({ ...report, cases: [{ ...item, status: 'PASS', testSource: before }] }, report);
assert.equal(comparison.cases[0].outcome, 'UNCOMPARABLE');
assert.equal(comparison.cases[0].reason, 'TEST_METHOD_CHANGED');
console.log('Verified source drift, conservative comparisons, formatting and retained target failures.');
