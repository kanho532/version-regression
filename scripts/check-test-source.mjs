import { history } from './history.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createFixture } from './create-fixture.mjs';
import { analyze, git, java, root, run, writeJson } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { discoverTests } from './analysis-service.mjs';
import { compareReports, explainRun, explainSchedule } from './queries.mjs';
import { prepareSchedule, saveSchedule } from './baseline-order.mjs';
import { importDocuments } from './surefire.mjs';
import { changedDependencies, sourceCheck, testIndex } from './test-source.mjs';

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
assert.equal(discovered.methods.find(m => m.test.endsWith('#ordinaryOrder')).sourceCheck, 'UNCHANGED');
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
assert.equal(report.cases.find(c => c.caseId === 'TC-NORMAL').baselineComparison.outcome, 'STABLE_PASS');
assert.equal(replay.comparable, false);
assert.equal(replay.scheduledFirstNewFailure, null);
assert.equal(replay.observedFailures, 1);
const comparison = compareReports({ ...report, cases: [{ ...item, status: 'PASS', testSource: before }] }, report);
assert.equal(comparison.cases[0].outcome, 'UNCOMPARABLE');
assert.equal(comparison.cases[0].reason, 'TEST_METHOD_CHANGED');
console.log('Verified source drift, conservative comparisons, formatting and retained target failures.');

// Each fixture has its own compilation unit so changes cannot mask other scenarios.
const contexts = [
  ['Independent', '', '@Test void sibling() { int value = N; }', 'UNCHANGED'],
  ['Direct', 'sibling();', '@Test void sibling() { int value = N; }'],
  ['Reference', 'Runnable work = this::sibling;', '@Test void sibling() { int value = N; }'],
  ['Helper', 'helper();', 'void helper() { int value = N; }'],
  ['Setup', '', '@BeforeEach void setup() { int value = N; }'],
  ['SharedField', '', 'int value = N;'],
  ['Ordered', '', '@Test void sibling() { int value = N; }', 'TEST_CONTEXT_CHANGED', '@TestMethodOrder(MethodOrderer.OrderAnnotation.class)']
];
function scanContexts(value) {
  for (const [name, body, member, , annotations = ''] of contexts) {
    const source = 'import org.junit.jupiter.api.*; ' + annotations + ' class ' + name +
      ' { @Test void mainTest() { ' + body + ' } ' + member.replace('N;', value + ';') + ' }';
    writeFileSync(join(repo, 'src/test/java', name + '.java'), source);
  }
  git(repo, 'add', 'src/test/java');
  git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'Change shared test context');
  return testIndex(JSON.parse(run(java, ['-jar', join(root, 'target/version-regression.jar'), '--junit', repo, 'HEAD'])));
}
const oldMethods = scanContexts(1);
const newMethods = scanContexts(2);
for (const [name, , , expected = 'TEST_CONTEXT_CHANGED'] of contexts) {
  const key = name + '#mainTest';
  const first = oldMethods.get(key);
  const last = newMethods.get(key);
  assert.notEqual(first.unitHash, last.unitHash);
  assert.equal(sourceCheck(first, last), expected, name);
  assert.equal(sourceCheck({ ...first, contextHash: undefined }, last), 'TEST_CONTEXT_CHANGED');
}
console.log('Verified independent sibling bodies, direct calls, references, helpers, setup, fields and ordered suites.');

function scanDependencies(n) {
  const units = {
    'support/Rules': 'package support; public class Rules { public static int expected() { return ' + n + '; } }',
    'support/Fixture': 'package support; public class Fixture { public int value() { return Rules.expected(); } }',
    'support/Peer': 'package support; class Peer { Cycle cycle; int value = ' + n + '; }',
    'support/Cycle': 'package support; public class Cycle { Peer peer; }',
    'other/Rules': 'package other; public class Rules { public static int expected() { return 1; } }',
    'checks/Inherit': 'package checks; import support.Fixture; public class Inherit extends Fixture { @org.junit.Test public void check() { value(); } }',
    'checks/StaticCase': 'package checks; import static support.Rules.expected; public class StaticCase { @org.junit.Test public void check() { expected(); } }',
    'checks/Cyclic': 'package checks; import support.*; public class Cyclic { Cycle field; @org.junit.Test public void check() {} }',
    'checks/Qualified': 'package checks; public class Qualified { @org.junit.Test public void check() { support.Rules.expected(); } }',
    'checks/Separate': 'package checks; import other.Rules; public class Separate { @org.junit.Test public void check() { Rules.expected(); } }'
  };
  for (const [file, text] of Object.entries(units)) {
    const dest = join(repo, 'src/test/java', file + '.java');
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, text);
  }
  git(repo, 'add', 'src/test/java');
  git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'Change external helpers');
  return testIndex(JSON.parse(run(java, ['-jar', join(root, 'target/version-regression.jar'), '--junit', repo, 'HEAD'])));
}
const baseIndex = scanDependencies(1);
const targetIndex = scanDependencies(2);
for (const name of ['Inherit', 'StaticCase', 'Qualified', 'Cyclic', 'Separate']) {
  const key = 'checks.' + name + '#check';
  const base = baseIndex.get(key);
  const target = targetIndex.get(key);
  assert.ok(base && target, name);
  assert.equal(base.unitHash, target.unitHash);
  const expected = name === 'Separate' ? [] : ['src/test/java/support/' + (name === 'Cyclic' ? 'Peer' : 'Rules') + '.java'];
  assert.deepEqual(changedDependencies(base, target), expected, name);
  assert.equal(sourceCheck(base, target), expected.length ? 'TEST_DEPENDENCY_CHANGED' : 'UNCHANGED');
  assert.equal(sourceCheck({ ...base, dependencies: undefined }, target), 'TEST_SOURCE_UNKNOWN');
}
console.log('Verified test base classes, static imports, qualified calls, cyclic helpers and unrelated packages.');
