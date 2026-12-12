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
  assert.deepEqual(errors, []);
  console.log('Verified preview, stale token rejection and immutable schedule', planId);
} finally {
  await browser?.close();
  server.close();
}
