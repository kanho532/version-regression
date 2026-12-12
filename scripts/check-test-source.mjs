import { history } from './history.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createFixture } from './create-fixture.mjs';
import { analyze, git, java, root, run, writeJson } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { discoverTests, junitDiff } from './analysis-service.mjs';
import { summarizeRepeats, compareReports, explainRun, explainSchedule } from './queries.mjs';
import { prepareSchedule, saveSchedule } from './baseline-order.mjs';
import { importDocuments } from './surefire.mjs';
import { changedDependencies, dependencyEvidence, sourceCheck, testIndex } from './test-source.mjs';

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
const ambiguous = structuredClone(changed);
const ordinary = ambiguous.targetTests.methods.find(m => m.test.endsWith('#ordinaryOrder'));
ambiguous.baseTests.methods.push(ambiguous.baseTests.methods.find(m => m.test === test));
ambiguous.targetTests.methods.push(ordinary, { ...ordinary, test: '订单#结算' });
const conflictPlan = store.confirm(store.draft({ ...ambiguous, projectId }, catalog).planId);
const filtered = await discoverTests(conflictPlan);
assert.equal(filtered.methods.find(m => m.test === test).inBaseline, false);
assert.ok(!filtered.methods.some(m => m.test === ordinary.test || m.test === '订单#结算'));
assert.ok(filtered.warnings.some(w => w.includes('目标方法重名 ' + ordinary.test)));
assert.ok(filtered.warnings.some(w => w.includes('Maven 选择器不支持 订单#结算')));
const direct = await junitDiff({ planId: plan.planId, test });
assert.match(direct.patch, /^-.*0\.09/m);
assert.match(direct.patch, /^\+.*0\.11/m);
await assert.rejects(junitDiff({ planId: draft.planId, test }), /confirmation/);
await assert.rejects(junitDiff({ planId: plan.planId, test, dependency: 0 }), /无效/);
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
const secondRun = importDocuments({ planId: ordered.planId, sha: changed.targetSha, executionId: 'different-import-id',
  bindings: Object.fromEntries(pairs.map(p => [p.caseId, p.test])),
  documents: [xml('roundsAfterSum', '<failure/>'), xml('ordinaryOrder', '<failure/>')] }, { directory });
const again = explainRun(secondRun, history({ directory }));
for (const [anchor, other] of [[report, again], [again, report]]) {
  const repeats = summarizeRepeats(anchor, [other]);
  const round = repeats.cases.find(c => c.caseId === 'TC-ROUND');
  assert.deepEqual([round.fail, round.excluded, round.pattern], [1, 1, 'INSUFFICIENT']);
  const duplicate = round.observations.find(o => o.reason === 'DUPLICATE_REPORT');
  assert.equal(duplicate.duplicateOf, round.observations.find(o => !o.reason).runId);
  assert.match(duplicate.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(repeats.cases.find(c => c.caseId === 'TC-NORMAL').pattern, 'MIXED');
}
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
  const { dependencyPaths } = dependencyEvidence(base, target);
  if (expected.length) {
    const via = { Inherit: 'Fixture', Cyclic: 'Cycle' }[name];
    const intermediate = via ? ['src/test/java/support/' + via + '.java'] : [];
    const path = [base.path, ...intermediate, expected[0]];
    assert.deepEqual(dependencyPaths, [{ file: expected[0], base: path, target: path }]);
  } else assert.deepEqual(dependencyPaths, []);
  assert.equal(sourceCheck(base, target), expected.length ? 'TEST_DEPENDENCY_CHANGED' : 'UNCHANGED');
  assert.equal(sourceCheck({ ...base, dependencies: undefined }, target), 'TEST_SOURCE_UNKNOWN');
}
console.log('Verified test base classes, static imports, qualified calls, cyclic helpers and unrelated packages.');

function indexed(references) {
  const sources = Object.fromEntries(Object.entries(references).map(([path, refs]) => [path, { hash: path, references: refs }]));
  return testIndex({ sources, methods: [{ path: 'Suite', test: 'Suite#run' }] }).get('Suite#run');
}
const left = indexed({ Suite: ['Z', 'A'], Z: ['Old'], A: ['Old'], Old: ['Suite'] });
const right = indexed({ Suite: ['Z', 'A', 'New'], Z: ['New'], A: ['New'], New: [] });
assert.deepEqual(dependencyEvidence(left, right).dependencyPaths, [
  { file: 'New', base: null, target: ['Suite', 'New'] },
  { file: 'Old', base: ['Suite', 'A', 'Old'], target: null }
]);

if (process.argv.includes('--browser')) {
  const { chromium } = await import('playwright');
  const { once } = await import('node:events');
  const { workbench } = await import('./workbench.mjs');
  const analysis = analyze(repo, 'HEAD^', 'HEAD');
  const linkedCatalog = { cases: catalog.cases.map((item, i) => ({ ...item,
    junit: ['checks.Inherit#check', 'checks.Separate#check', 'checks.Cyclic#check'][i] })) };
  const linked = store.draft({ ...analysis, projectId }, linkedCatalog);
  assert.equal(analysis.recommendations.length, 0);
  assert.deepEqual(linked.items.map(item => item.selected), [true, false, true]);
  assert.equal(linked.items[0].testImpact.kind, 'TEST_DEPENDENCY_CHANGED');
  const snapshot = store.draft({ ...analysis, projectId }, catalog);
  const confirmed = store.confirm(snapshot.planId, [{ caseId: 'TC-ROUND', selected: true, reason: '检查依赖路径' }]);
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'dependency-path-check', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, 'scripts/agent.mjs')],
    env: { ...process.env, REGRESSION_PROJECTS: process.env.REGRESSION_PROJECTS } }));
  try {
    const response = await client.callTool({ name: 'discover_junit', arguments: { planId: confirmed.planId } });
    const method = response.structuredContent.methods.find(m => m.test === 'checks.Inherit#check');
    assert.equal(method.sourceCheck, 'TEST_DEPENDENCY_CHANGED');
    assert.deepEqual(method.dependencyPaths[0].target, ['src/test/java/checks/Inherit.java',
      'src/test/java/support/Fixture.java', 'src/test/java/support/Rules.java']);
    const diff = args => client.callTool({ name: 'junit_diff', arguments: { planId: confirmed.planId,
      test: method.test, ...args } });
    const patch = (await diff({ dependency: 0 })).structuredContent;
    assert.deepEqual(patch.paths, ['src/test/java/support/Rules.java']);
    assert.match(patch.patch, /return 2;/);
    assert.equal((await diff({})).structuredContent.patch, '');
    assert.equal((await diff({ dependency: 1 })).isError, true);
    assert.equal((await diff({ test: '../Rules.java' })).isError, true);
  } finally {
    await client.close();
  }
  const server = workbench();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(10000);
    const url = 'http://127.0.0.1:' + server.address().port;
    const params = new URLSearchParams({ planId: confirmed.planId, test: 'checks.Inherit#check' });
    for (const invalid of ['dependency=-1', 'dependency=7', 'path=src/main/java/Other.java']) {
      assert.equal((await fetch(url + '/api/junit-diff?' + params + '&' + invalid)).status, 400);
    }
    // Serve the isolated test archive without mixing synthetic records into the user's history.
    const repeatData = summarizeRepeats(report, [again]);
    await page.route('**/api/runs', route => route.fulfill({ json: { runs: [report, again], warnings: [] } }));
    await page.route('**/api/detail?*', route => route.fulfill({ json: report }));
    await page.route('**/api/repeats?*', route => route.fulfill({ json: repeatData }));
    await page.goto(url);
    const panel = page.locator('.repeat-results');
    await panel.locator(':scope > summary').click();
    await panel.getByText(/TC-ROUND · 可比结果不足.*失败 1.*排除 1/).click();
    await panel.getByText(/排除原因.*重复导入同一份 XML/).waitFor();
    await panel.getByText(/XML SHA-256 [0-9a-f]{64}/).waitFor();
    await panel.getByText(/TC-NORMAL · 通过与失败并存/).waitFor();
    assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth));
    await page.unrouteAll();

    const click = name => page.getByRole('button', { name, exact: true }).click();
    await click('计划历史');
    await page.getByLabel('搜索计划').fill(confirmed.planId);
    await click('查询');
    await page.locator('#archive-list button[data-id="' + confirmed.planId + '"]').click();
    await page.getByText('绑定 Maven 测试方法').click();
    await click('查找 JUnit 方法');
    const select = page.locator('#junit-methods select');
    await select.selectOption('checks.Inherit#check');
    const routes = page.locator('#junit-methods .test-routes');
    await routes.locator(':scope > summary').click();
    await routes.getByText('查看辅助文件差异').click();
    await routes.locator('.added').filter({ hasText: 'return 2;' }).waitFor();
    await routes.locator('.removed').filter({ hasText: 'return 1;' }).waitFor();
    for (const side of ['基线', '目标']) {
      await routes.getByText(side + '　src/test/java/checks/Inherit.java → src/test/java/support/Fixture.java → src/test/java/support/Rules.java').waitFor();
    }
    assert.ok(await routes.evaluate(node => node.scrollWidth <= node.clientWidth));
    await select.selectOption('checks.Separate#check');
    assert.equal(await routes.count(), 0);
    console.log('Verified mobile dependency paths and clearing after selection changes.');
  } finally {
    await browser?.close();
    server.close();
  }
}
