import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { git, root, writeJson } from './runtime.mjs';
import { workbench } from './workbench.mjs';
import { explainRun } from './queries.mjs';

if (!process.argv[2]) throw Error('Provide the defect worktree from npm run demo:maven');
const repo = resolve(process.argv[2]);
const sha = git(repo, 'rev-parse', 'HEAD').trim();
assert.equal(sha, git(repo, 'rev-parse', 'defect').trim());
const xml = join(repo, 'target', 'surefire-reports', 'TEST-demo.order.CheckoutTest.xml');
const dir = mkdtempSync(join(root, '.local', 'import-test-'));
process.env.REGRESSION_PROJECTS = join(dir, 'projects.json');
const catalog = join(dir, 'cases.json');
const data = JSON.parse(readFileSync(join(root, 'fixtures', 'catalog.json'), 'utf8'));
data.cases[2] = { id: 'TC-EXTERNAL', title: '外部库存复核', types: ['demo.order.InventoryService'], revision: 2 };
writeJson(catalog, data);
writeJson(process.env.REGRESSION_PROJECTS, [{ id: 'import-test', repo, catalog }]);
const server = workbench();
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  const url = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await page.goto(url);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  await click('新建分析');
  await page.locator('#project option').first().waitFor({ state: 'attached' });
  await page.locator('#base').fill('baseline');
  await page.locator('#target').fill(sha);
  const analyzed = page.waitForResponse(r => r.url().endsWith('/api/analyze'));
  await click('生成推荐计划');
  async function reopen(id, status) {
    await page.reload();
    await click('计划历史');
    await page.getByLabel('搜索计划').fill(id);
    await page.getByLabel('计划状态').selectOption(status);
    await click('查询');
    await page.locator('#archive-list button[data-id="' + id + '"]').click();
    await page.locator('#workflow').waitFor();
    assert.ok(await page.locator('#compare').isHidden());
  }
  const { draft } = await (await analyzed).json();
  await reopen(draft.planId, 'DRAFT');
  await page.getByRole('checkbox', { name: /外部库存复核/ }).check();
  async function saveAndReload() {
    const response = page.waitForResponse(r => r.url().endsWith('/api/save-review'));
    await click('保存草稿');
    const saved = await (await response).json();
    assert.equal(saved.originalDraftId, draft.planId);
    await page.locator('#feedback').filter({ hasText: '草稿已保存' }).waitFor();
    await reopen(saved.planId, 'DRAFT');
    assert.ok(await page.getByRole('checkbox', { name: /外部库存复核/ }).isChecked());
  }
  await saveAndReload();
  await click('确认计划');
  assert.equal(await page.locator('#review').evaluate(f => f.checkValidity()), false);
  await page.getByPlaceholder('填写调整理由').filter({ visible: true }).fill('全量核对');
  await saveAndReload();
  assert.equal(await page.getByPlaceholder('填写调整理由').filter({ visible: true }).inputValue(), '全量核对');
  const confirmed = page.waitForResponse(r => r.url().endsWith('/api/confirm'));
  await click('确认计划');
  const { planId } = await (await confirmed).json();
  await reopen(planId, 'CONFIRMED');
  assert.ok(await page.locator('#save-review').isHidden());
  await page.locator('#workflow').getByText(/人工调整.*全量核对/).waitFor();
  assert.ok(await page.getByRole('checkbox', { name: /外部库存复核/ }).isDisabled());
  await page.getByText(/内置执行器不支持.*TC-EXTERNAL v2/).waitFor();
  assert.equal(await page.locator('#execute').isVisible(), false);
  await page.getByText('导入 JUnit XML 报告').click();
  assert.equal(await page.locator('#import-target').textContent(), sha);
  await page.locator('#build-id').fill(randomUUID());
  await page.locator('#xml-files').setInputFiles(xml);
  if (process.argv.includes('--coverage')) {
    await page.locator('#coverage-file').setInputFiles(join(repo, 'target', 'jacoco.xml'));
  }
  await click('预览测试方法');
  if (process.argv.includes('--coverage')) await page.locator('#bindings .coverage summary').filter({ hasText: '2/2' }).waitFor();
  const bind = (id, method) => page.locator('#bindings select[data-id="' + id + '"]')
    .selectOption('demo.order.CheckoutTest#' + method);
  await bind('TC-ROUND', 'roundsAfterSum');
  await bind('TC-NORMAL', 'roundsAfterSum');
  await bind('TC-EXTERNAL', 'availableStock');
  await page.getByLabel('已核对构建对应上述目标提交').check();
  await click('确认导入');
  await page.getByText('同一方法只能绑定一个用例').waitFor();
  await bind('TC-NORMAL', 'ordinaryOrder');
  const saved = page.waitForResponse(r => r.url().endsWith('/api/surefire'));
  await click('确认导入');
  const result = await (await saved).json();
  assert.equal(result.status, 'FAIL', JSON.stringify(result));
  assert.equal(result.counts.PASS, 2);
  const report = explainRun({ runId: result.runId });
  assert.equal(report.planId, planId);
  assert.equal(report.sha, sha);
  if (process.argv.includes('--coverage')) {
    assert.equal(report.coverage.hit, 2);
    await page.locator('#detail .coverage summary').click();
    await page.locator('#detail .coverage').getByText(/第 9 行 · 已覆盖/).waitFor();
  }
  assert.equal(report.cases.find(c => c.caseId === 'TC-EXTERNAL').revision, 2);
  await page.locator('#detail').getByText(/0\.09.*0\.10/).first().waitFor();
  assert.deepEqual(errors, []);
  console.log('Verified real XML import, duplicate prevention, revised case and failure evidence', result.runId);
} finally {
  await browser?.close();
  server.close();
}
