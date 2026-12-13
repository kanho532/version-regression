import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createFixture } from './create-fixture.mjs';
import { git, writeJson } from './runtime.mjs';
import { workbench } from './workbench.mjs';

const repo = createFixture();
writeFileSync(join(repo, 'src/test/java/demo/order/HelperTest.java'), [
  'package demo.order;',
  'class HelperTest {',
  '    @org.junit.jupiter.api.Test void throughHelper() { checkStock(); }',
  '    void checkStock() { new InventoryService().stock(); }',
  '    @org.junit.jupiter.api.Test void acrossFiles() { var checks = new OrderChecks(); checks.verify(); }',
  '}'
].join('\n'));
writeFileSync(join(repo, 'src/test/java/demo/order/OrderChecks.java'),
  'package demo.order; class OrderChecks { void verify() { new InventoryService().stock(); } }');
for (const name of ['alpha', 'beta']) {
  const module = join(repo, 'units', name);
  mkdirSync(join(module, 'src/main/java/sample'), { recursive: true });
  mkdirSync(join(module, 'src/test/java/sample'), { recursive: true });
  const type = name === 'alpha' ? 'Alpha' : 'Beta';
  writeFileSync(join(module, 'src/main/java/sample', type + '.java'), 'package sample; public class ' + type + ' { public void run(){} }');
  writeFileSync(join(module, 'src/test/java/sample/SharedTest.java'),
    'package sample; class SharedTest { @org.junit.jupiter.api.Test void check(){ new ' + type + '().run(); } }');
}
git(repo, 'add', 'src/test/java', 'units');
git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'Test helper discovery');
const helperSha = git(repo, 'rev-parse', 'HEAD').trim();
const target = git(repo, 'rev-parse', 'defect').trim();
process.env.REGRESSION_PROJECTS = join(repo, 'projects.json');
writeJson(process.env.REGRESSION_PROJECTS, [
  { id: 'order', repo, catalog: 'fixtures/catalog.json', orderFixtureCommits: [target] },
]);
const server = workbench();
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  const url = 'http://127.0.0.1:' + server.address().port;
  const denied = await fetch(url + '/api/execute', { method: 'POST',
    headers: { Origin: 'https://example.invalid', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(denied.status, 403);
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const page = await browser.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  await click('新建分析');
  await page.locator('#commits option[value="' + target + '"]').waitFor({ state: 'attached' });
  await page.locator('#base').fill('baseline');
  await page.locator('#target').fill('defect');
  await click('生成推荐计划');
  await page.locator('#choices .path').first().waitFor();
  const signature = 'demo.order.DiscountPolicy.total(BigDecimal, int)';
  async function checkPaths(panel) {
    await panel.locator('summary').click();
    for (const side of ['基线版本', '目标版本']) {
      const route = panel.locator('.route').filter({ hasText: side + ' · 2 层' });
      assert.deepEqual(await route.locator('code').allTextContents(), [
        'demo.order.CheckoutServer.orders(HttpExchange)',
        'demo.order.CheckoutService.place(BigDecimal, int)', signature
      ]);
      assert.match(await route.innerText(), /CheckoutService.java:13/);
    }
  }
  await checkPaths(page.locator('#choices .choice').filter({ hasText: 'TC-ROUND' }).locator('.call-paths'));
  await page.locator('#choices .methods').getByText(signature).waitFor();
  await page.locator('#choices .methods').getByText(/目标.*DiscountPolicy.java:7–11/).waitFor();
  await page.locator('.diff summary').filter({ hasText: 'DiscountPolicy.java' }).click();
  await page.locator('.diff .added').filter({ hasText: 'RoundingMode.HALF_UP' }).waitFor();
  await page.locator('.diff .removed').filter({ hasText: 'BigDecimal.valueOf(quantity)' }).waitFor();
  await page.getByRole('checkbox', { name: /库存余量/ }).check();
  await page.getByPlaceholder('填写调整理由').filter({ visible: true }).fill('验证库存');
  const confirmation = page.waitForResponse(response => response.url().endsWith('/api/confirm'));
  await click('确认计划');
  await page.getByText('绑定 Maven 测试方法').click();
  await click('查找 JUnit 方法');
  const selects = page.locator('#junit-methods select');
  const methods = ['roundsAfterSum', 'ordinaryOrder', 'availableStock'].map(m => 'demo.order.CheckoutTest#' + m);
  for (const [i, method] of methods.entries()) await selects.nth(i).selectOption(method);
  await selects.nth(2).selectOption(methods[0]);
  assert.ok(await page.getByText('下载方法绑定 JSON').isDisabled());
  const commands = page.locator('.maven-commands pre');
  assert.equal(await commands.count(), 0);
  await selects.nth(2).selectOption(methods[2]);
  const { planId } = await (await confirmation).json();
  const prefix = 'npm run maven:plan -- ' + planId + ' ./methods-' + planId.slice(0, 12) + '.json';
  assert.deepEqual(await commands.allTextContents(), [prefix + ' --execute ' + target,
    prefix + ' --execute ' + target + ' --coverage', prefix + ' --baseline ' + git(repo, 'rev-parse', 'baseline').trim()]);
  const download = page.waitForEvent('download');
  await click('下载方法绑定 JSON');
  const rows = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
  assert.deepEqual(rows.map(r => r.test), methods);
  assert.deepEqual(rows.map(r => r.caseId), ['TC-ROUND', 'TC-NORMAL', 'TC-STOCK']);
  const result = page.waitForResponse(response => response.url().endsWith('/api/execute'));
  await click('执行已确认计划');
  const run = await (await result).json();
  assert.equal(run.status, 'FAIL', run.error);
  assert.equal(run.counts.PASS, 2);
  await page.locator('article').getByText('运行编号　' + run.runId).waitFor();
  await page.locator('article td.mismatch').filter({ hasText: '0.10' }).waitFor();
  const reportDownload = page.waitForEvent('download');
  await page.locator('article').getByText('下载离线回归报告（HTML）').click();
  const artifact = await reportDownload;
  assert.match(artifact.suggestedFilename(), /^regression-[a-f0-9]{12}\.html$/);
  const offline = await browser.newPage();
  await offline.context().setOffline(true);
  await offline.setContent(readFileSync(await artifact.path(), 'utf8'));
  assert.equal(await offline.title(), '版本回归测试报告');
  const body = await offline.locator('body').innerText();
  for (const part of [run.runId, planId, target, signature, '0.09', '0.10', '验证库存', 'TC-ROUND']) {
    assert.ok(body.includes(part), part);
  }
  assert.equal(await offline.locator('script,iframe,img,link').count(), 0);
  await offline.close();
  assert.equal((await fetch(url + '/api/report?runId=unknown')).status, 400);
  await checkPaths(page.locator('article > details[open] .call-paths'));
  const runtime = page.locator('article > details[open] .runtime-stacks');
  await runtime.locator('summary').click();
  await runtime.getByText('已匹配同版本静态路径 1 条').waitFor();
  assert.equal(await runtime.locator('li').count(), 3);
  assert.ok((await runtime.locator('li').last().innerText()).includes(signature));
  const changed = page.locator('article > details[open] .methods');
  await changed.locator('summary').click();
  await changed.getByText(signature).waitFor();
  assert.equal(await page.locator('article > details').filter({ hasText: '库存余量' }).locator('.methods').count(), 0);
  await page.locator('article summary').filter({ hasText: '库存余量' }).click();
  await page.locator('article').getByText(/人工调整.*验证库存/).waitFor();
  await click('用例管理');
  const catalog = page.locator('#catalog');
  await catalog.getByText(/当前修订 1/).waitFor();
  await page.locator('#catalog-case').selectOption('');
  await page.locator('#case-id').fill('TC-ADDED');
  await page.locator('#case-title').fill('库存复核');
  await page.getByText('从提交选择 JUnit 方法').click();
  await page.locator('#catalog-commits option[value="' + target + '"]').waitFor({ state: 'attached' });
  await page.locator('#catalog-sha').fill(helperSha);
  await click('扫描测试源码');
  await catalog.getByText(/发现 5 个唯一方法/).waitFor();
  await page.locator('#catalog-method').selectOption('demo.order.HelperTest#throughHelper');
  const indirect = page.locator('#catalog-targets .target-hint');
  await indirect.getByText(/同类辅助调用.*throughHelper.*第 3 行.*checkStock/).waitFor();
  assert.match(await indirect.innerText(), /demo\.order\.InventoryService/);
  await page.locator('#catalog-method').selectOption('demo.order.HelperTest#acrossFiles');
  await indirect.getByText(/HelperTest.java:5.*OrderChecks#verify/).waitFor();
  await indirect.getByText(/引用位置.*OrderChecks.java:1/).waitFor();
  await page.locator('#catalog-sha').fill(target);
  await click('扫描测试源码');
  await catalog.getByText(/发现 3 个唯一方法/).waitFor();
  await page.locator('#catalog-filter').fill('ordinary');
  const picker = page.locator('#catalog-method');
  assert.equal(await picker.locator('option').count(), 2);
  const test = 'demo.order.CheckoutTest#ordinaryOrder';
  await picker.selectOption(test);
  await catalog.getByText(/CheckoutTest.java:/).waitFor();
  await page.locator('#case-types').fill('demo.order.InventoryService');
  const hint = page.locator('#catalog-targets .target-hint').filter({ hasText: 'demo.order.CheckoutService' });
  await hint.getByText(/字段引用.*CheckoutService.java:/).waitFor();
  await hint.getByRole('checkbox').check();
  await click('填入当前用例');
  await click('填入当前用例');
  assert.equal(await page.locator('#case-types').inputValue(), 'demo.order.InventoryService\ndemo.order.CheckoutService');
  assert.equal(await page.locator('#case-junit').inputValue(), test);
  await page.locator('#catalog-sha').fill('abc');
  assert.ok(await picker.isHidden());
  await click('扫描测试源码');
  await catalog.getByText('请选择或输入完整提交 SHA。').waitFor();
  await page.locator('#case-types').fill('demo.order.InventoryService');
  await click('保存用例');
  await catalog.getByText(/当前修订 1.*已保存/).waitFor();
  await page.locator('#case-title').fill('结算复核');
  await page.locator('#case-types').fill('demo.order.CheckoutService');
  await click('保存用例');
  await catalog.getByText(/当前修订 2.*已保存/).waitFor();
  assert.equal(await page.locator('#case-junit').inputValue(), 'demo.order.CheckoutTest#ordinaryOrder');
  await page.locator('#catalog-case').selectOption('TC-STOCK');
  await page.locator('#catalog-sha').fill(target);
  await click('扫描测试源码');
  await catalog.getByText(/发现 3 个唯一方法/).waitFor();
  const occupied = picker.locator('option[value="' + test + '"]');
  assert.match(await occupied.textContent(), /TC-ADDED/);
  assert.equal(await occupied.evaluate(option => option.disabled), true);
  await occupied.evaluate(option => {
    option.selected = true;
    option.parentElement.dispatchEvent(new Event('change'));
  });
  assert.ok(await page.locator('#catalog-use').isDisabled());
  assert.equal(await page.locator('#case-junit').inputValue(), '');
  await page.locator('#catalog-sha').fill(helperSha);
  await click('扫描测试源码');
  await catalog.getByText(/发现 5 个唯一方法/).waitFor();
  await catalog.getByText('批量新增用例').click();
  const batch = page.locator('#batch-rows');
  assert.equal(await batch.locator('input[value="' + test + '"]').count(), 0);
  await page.locator('#case-title').fill('保留草稿');
  await page.locator('#catalog-filter').fill('HelperTest');
  const boxes = batch.getByRole('checkbox');
  assert.equal(await boxes.count(), 2);
  await boxes.first().check();
  await boxes.last().check();
  await page.locator('#batch-save').click();
  await catalog.getByText(/已新增 2 条用例/).waitFor();
  assert.equal(await page.locator('#case-title').inputValue(), '保留草稿');
  assert.equal(await page.locator('#catalog-case option[value^="JU-"]').count(), 2);
  const scope = page.locator('#catalog-module');
  await click('从测试提交查找模块');
  await page.getByLabel('从测试提交查找模块结果').selectOption('units/alpha');
  assert.equal(await scope.inputValue(), 'units/alpha');
  const firstScan = page.waitForResponse(r => r.url().includes('/api/catalog-tests?'));
  await click('扫描测试源码');
  const previous = await (await firstScan).json();
  await batch.getByText(/sample.Alpha/).waitFor();
  await scope.fill('units/beta');
  assert.ok(await page.locator('#catalog-results').isHidden());
  await click('扫描测试源码');
  await catalog.getByText(/units\/beta\/src\/test\/java · 发现 1 个唯一方法/).waitFor();
  await batch.getByText(/sample.Beta/).waitFor();
  const stale = await page.evaluate(async scan => {
    const response = await fetch('/api/catalog-import', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: scan.projectId, module: 'units/beta', sha: scan.sha,
        token: scan.token, scanId: scan.scanId, tests: [scan.methods[0].test] }) });
    return response.text();
  }, previous);
  assert.match(stale, /扫描范围或候选方法已变化/);
  await boxes.first().check();
  await page.locator('#batch-save').click();
  await catalog.getByText(/已新增 1 条用例/).waitFor();
  const persisted = await (await fetch(url + '/api/catalog?projectId=order')).json();
  assert.deepEqual(persisted.catalog.cases.filter(c => c.junit === 'sample.SharedTest#check')
    .map(c => c.types), [['sample.Beta']]);
  assert.equal(await page.locator('#catalog-case option[value^="JU-"]').count(), 3);
  await catalog.getByText('关闭').click();
  await click('新建分析');
  await page.locator('#base').fill('baseline');
  await page.locator('#target').fill('defect');
  await click('生成推荐计划');
  const added = page.getByRole('checkbox', { name: /结算复核/ });
  await added.waitFor();
  assert.ok(await added.isChecked());
  for (const row of await page.locator('#choices .choice').all()) {
    const box = row.getByRole('checkbox');
    if (await box.isChecked() && !(await row.innerText()).includes('TC-ADDED')) {
      await box.uncheck();
      await row.getByPlaceholder('填写调整理由').fill('仅验证固定方法');
    }
  }
  await click('确认计划');
  await page.getByText(/内置执行器不支持.*TC-ADDED v2/).waitFor();
  assert.equal(await page.locator('#execute').isVisible(), false);
  await page.getByText('绑定 Maven 测试方法').click();
  await click('查找 JUnit 方法');
  await commands.first().waitFor();
  assert.equal(await selects.count(), 1);
  assert.ok(await selects.first().isDisabled());
  assert.equal(await selects.first().inputValue(), test);
  assert.match(await commands.first().textContent(), new RegExp('^npm run maven:plan -- [a-f0-9]{64} --execute ' + target + '$'));
  mkdirSync(join(repo, 'libs/core/src/main/java/sample'), { recursive: true });
  writeFileSync(join(repo, 'libs/core/src/main/java/sample/Model.java'), 'package sample; public class Model {}');
  git(repo, 'add', 'libs');
  writeFileSync(join(repo, 'src/main/java/demo/order/Cycle.java'),
    'package demo.order;\nclass First { Second b; } class Second {}');
  git(repo, 'add', 'src/main/java/demo/order/Cycle.java');
  git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'Add one-way dependency');
  const oneWaySha = git(repo, 'rev-parse', 'HEAD').trim();
  writeFileSync(join(repo, 'src/main/java/demo/order/Cycle.java'),
    'package demo.order; class First { Second b; } class Second { First a; }');
  writeFileSync(join(repo, 'libs/core/src/main/java/sample/Model.java'), 'package sample; public class Model { int price; Object config = Model.class.getResource("/price.txt"); }');
  mkdirSync(join(repo, 'libs/core/src/main/resources'), { recursive: true });
  writeFileSync(join(repo, 'libs/core/src/main/resources/price.txt'), '25');
  const descriptor = 'units/alpha/src/main/resources/META-INF/services';
  mkdirSync(join(repo, descriptor), { recursive: true });
  writeFileSync(join(repo, descriptor, 'sample.Plugin'), 'sample.Alpha');
  git(repo, 'add', 'src/main/java/demo/order/Cycle.java', 'libs', 'units');
  git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'Add integration cycle');
  await page.keyboard.press('Escape');
  await page.locator('#workflow').waitFor({ state: 'hidden' });
  const cycleSha = git(repo, 'rev-parse', 'HEAD').trim();
  await click('新建分析');
  await page.locator('#base').fill(oneWaySha);
  await page.locator('#target').fill(cycleSha);
  await click('生成推荐计划');
  const integration = page.locator('#choices .class-order');
  await integration.getByText('类集成测试排序').click();
  await integration.getByText(cycleSha, { exact: true }).waitFor();
  await integration.getByText(/静态图成本下界 1.*当前顺序达到下界/).waitFor();
  await integration.getByLabel('集成组范围').selectOption('cycles');
  await integration.getByLabel('筛选集成组').fill('First');
  await integration.getByText(/精确排序.*待处理 1 条/).waitFor();
  await integration.getByText(/First → demo.order.Second.*Cycle.java:1/).waitFor();
  await integration.locator('.cycle-path summary').click();
  await integration.getByText(/最短闭环（2 条边）.*First → demo.order.Second → demo.order.First/).waitFor();
  await integration.getByText(/Second → demo.order.First.*Cycle.java:1/).waitFor();
  assert.equal(await integration.locator('li').count(), 2);
  await integration.getByLabel('集成排序版本').selectOption(oneWaySha);
  await integration.getByText(oneWaySha, { exact: true }).waitFor();
  await integration.getByLabel('集成组范围').selectOption('cycles');
  await integration.getByText('没有匹配的集成组。').waitFor();
  await integration.getByLabel('集成排序版本').selectOption('compare');
  await integration.getByText(/循环组 0 → 1.*循环内类型 0 → 2/).waitFor();
  await integration.getByText('进入循环（2）').click();
  await integration.getByText('demo.order.First · 两版均有此类型').waitFor();
  await integration.getByText('新增待处理依赖（1）').click();
  await integration.getByText(/First → demo.order.Second.*Cycle.java:1/).waitFor();
  await integration.getByText(/相对顺序反转.*Cycle.java:2.*Cycle.java:1/).waitFor();
  await integration.getByText('仅目标图识别的依赖（1）').click();
  await integration.getByText(/Second → demo.order.First.*Cycle.java:1/).waitFor();
  const directory = integration.getByLabel('集成排序模块目录');
  await directory.fill('libs/core');
  await directory.press('Enter');
  await integration.getByText('分析目录 · libs/core/src/main/java').waitFor();
  await integration.getByText(/循环组 0 → 0/).waitFor();
  await integration.getByLabel('集成排序版本').selectOption(cycleSha);
  await integration.getByText(/1 个类型 · 0 条依赖/).waitFor();
  await directory.fill('');
  await integration.getByText('应用模块').click();
  await integration.getByText(/静态图成本下界 1/).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#workflow').waitFor({ state: 'hidden' });
  await click('新建分析');
  await page.locator('#base').fill(oneWaySha);
  await page.locator('#target').fill(cycleSha);
  await click('查找版本模块');
  const modules = page.getByLabel('查找版本模块结果');
  await modules.selectOption('units/alpha');
  assert.match(await modules.locator('option:checked').innerText(), /变更.*生产 1→1/);
  await page.locator('#analysis-picker').getByText(/服务配置 · 新增 · units.*sample.Plugin/).waitFor();
  await modules.selectOption('libs/core');
  assert.equal(await page.locator('#analysis-picker p').count(), 0);
  await page.locator('#analysis-picker').getByText(/生产源码 新增 0、修改 1、删除 0/).waitFor();
  assert.match(await modules.locator('option:checked').innerText(), /变更.*生产 1→1/);
  await page.locator('#base').fill(cycleSha);
  assert.ok(await modules.isHidden());
  await page.locator('#base').fill(oneWaySha);
  await click('查找版本模块');
  await modules.selectOption('libs/core');
  assert.equal(await page.locator('#analysis-module').inputValue(), 'libs/core');
  await page.locator('#target').fill(oneWaySha);
  assert.ok(await modules.isHidden());
  await page.locator('#target').fill(cycleSha);
  await click('生成推荐计划');
  await page.getByText('计划模块 · libs/core').waitFor();
  await page.getByText(/变更类型 1 个.*sample.Model/).waitFor();
  await page.getByText(/目标资源读取.*price.txt.*sample.Model.*Model.java:1/).waitFor();
  await page.locator('#choices .diff summary').first().click();
  await page.locator('#choices .diff pre').filter({ hasText: 'int price' }).waitFor();
  assert.equal(await directory.inputValue(), 'libs/core');
  assert.deepEqual(errors, []);
  console.log('Web analysis, manual adjustment, confirmation and real browser execution passed:', run.runId);
} finally {
  await browser?.close();
  server.close();
}
