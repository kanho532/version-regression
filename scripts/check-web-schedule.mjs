import { randomUUID } from 'node:crypto';
import { explainRun } from './queries.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { workbench } from './workbench.mjs';

const [id, file] = process.argv.slice(2);
const { pairs } = JSON.parse(readFileSync(file, 'utf8'));
const reports = pairs.flatMap(pair => [pair.junit, pair.jacoco]);
const server = workbench();
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  const url = 'http://127.0.0.1:' + server.address().port;
  const plan = key => fetch(url + '/api/plan?planId=' + key).then(r => r.json());
  const original = await plan(id);
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(7000);
  await page.goto(url);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  await click('计划历史');
  await page.getByLabel('搜索计划').fill(id);
  await click('查询');
  await page.locator('#archive-list button[data-id="' + id + '"]').click();
  await page.getByText('用基线覆盖率重新排序').click();
  await page.locator('#baseline-manifest').setInputFiles(file);
  const files = page.locator('#baseline-files');
  await files.setInputFiles(reports.slice(1));
  await click('预览执行顺序');
  await page.locator('#feedback').filter({ hasText: '报告缺失' }).waitFor();
  await files.setInputFiles(reports);
  const endpoint = url + '/api/schedule';
  const request = page.waitForRequest(endpoint);
  await click('预览执行顺序');
  const orders = page.locator('#schedule-preview section');
  await orders.nth(2).waitFor();
  const ids = async locator => (await locator.locator('li').allTextContents()).map(s => s.trim().split(/\s/)[0]);
  const [stock, round, normal] = ['TC-STOCK', 'TC-ROUND', 'TC-NORMAL'];
  assert.deepEqual(await ids(orders.nth(0)), [stock, round, normal]);
  assert.deepEqual(await ids(orders.nth(1)), [round, normal, stock]);
  assert.deepEqual(await ids(orders.nth(2)), [round, stock, normal]);
  const stale = await fetch(endpoint, {
    method: 'POST', headers: { Origin: url, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...(await request).postDataJSON(), strategy: 'TOTAL', token: '0'.repeat(64) })
  });
  assert.equal(stale.status, 400);
  assert.match(await stale.text(), /预览已失效/);
  await files.setInputFiles(reports.reverse());
  assert.equal(await orders.count(), 0);
  await click('预览执行顺序');
  const saved = page.waitForResponse(r => r.url() === endpoint && r.request().postDataJSON().strategy === 'ADDITIONAL');
  await click('保存为新增覆盖行优先计划');
  const { planId } = await (await saved).json();
  await page.locator('#choices .schedule li').first().waitFor();
  assert.deepEqual(await ids(page.locator('#choices .schedule')), [round, stock, normal]);
  assert.equal((await plan(planId)).schedule.parentPlanId, id);
  assert.deepEqual(await plan(id), original);
  if (process.argv[4]) {
    const target = JSON.parse(readFileSync(process.argv[4], 'utf8'));
    assert.equal(target.planId, planId);
    target.executionId = randomUUID();
    await page.getByText('导入逐用例覆盖率报告').click();
    const setManifest = () => page.locator('#isolated-manifest').setInputFiles({
      name: 'manifest.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(target))
    });
    await page.locator('#isolated-files').setInputFiles(target.pairs.flatMap(p => [p.junit, p.jacoco]));
    target.pairs[0].revision++;
    await setManifest();
    await click('预览逐用例结果');
    await page.locator('#feedback').filter({ hasText: '修订号与计划不符' }).waitFor();
    target.pairs[0].revision--;
    await setManifest();
    await click('预览逐用例结果');
    const rows = page.locator('#isolated-preview li');
    await rows.first().waitFor();
    assert.equal(await rows.count(), 3);
    assert.match(await rows.allTextContents().then(lines => lines.join(' ')), /TC-ROUND　断言失败　变更行 2\/2/);
    const imported = page.waitForResponse(r => r.url() === url + '/api/isolated' && !r.request().postDataJSON().preview);
    await click('确认导入逐用例报告');
    const result = await (await imported).json();
    assert.equal(result.status, 'FAIL');
    assert.equal(result.counts.PASS, 2);
    const report = explainRun({ runId: result.runId });
    assert.equal(report.source.isolated.length, 3);
    assert.equal(report.cases.find(c => c.caseId === stock).coverage.hit, 0);
    await page.locator('#detail').getByText(/0\.09.*0\.10/).first().waitFor();
    await page.locator('#detail .schedule summary').click();
    await page.locator('#detail .schedule li').filter({ hasText: /TC-ROUND.*基线通过.*新增失败/ }).waitFor();
    assert.equal(await page.locator('#detail .schedule li').filter({ hasText: '持续通过' }).count(), 2);
    const replay = page.locator('#detail .schedule-replay');
    await replay.getByText('首个新增失败　原计划第 2 位 → 排序后第 1 位').waitFor();
    const counts = replay.locator('[aria-live] p');
    assert.deepEqual(await counts.allTextContents(), ['原计划　断言失败 0，其中新增 0', '排序后　断言失败 1，其中新增 1']);
    await replay.getByRole('slider', { name: '模拟执行用例数' }).press('ArrowRight');
    assert.deepEqual(await counts.allTextContents(), ['原计划　断言失败 1，其中新增 1', '排序后　断言失败 1，其中新增 1']);
    assert.equal(await replay.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    const partial = (await imported).request().postDataJSON();
    partial.executionId = randomUUID();
    partial.pairs = partial.pairs.slice(0, 1);
    const savedPartial = await fetch(url + '/api/isolated', {
      method: 'POST', headers: { Origin: url, 'Content-Type': 'application/json' },
      body: JSON.stringify(partial)
    });
    assert.ok(savedPartial.ok);
    const incomplete = await savedPartial.json();
    assert.equal(incomplete.counts.MISSING, 2);
    await page.reload();
    await page.getByLabel('查找运行').fill(incomplete.runId);
    await page.locator('#detail').getByText('运行编号　' + incomplete.runId).waitFor();
    await page.locator('#detail .schedule summary').click();
    await replay.getByText(/首个断言失败.*目标结果不完整/).waitFor();
    assert.equal(await replay.getByRole('slider').count(), 0);
    console.log('Verified isolated target import', result.runId);
  }
  assert.deepEqual(errors, []);
  console.log('Verified preview, stale token rejection and immutable schedule', planId);
} finally {
  await browser?.close();
  server.close();
}
