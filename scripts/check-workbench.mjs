import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { workbench } from './workbench.mjs';

const server = workbench();
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.getByLabel('查找运行').fill('defect-first');
  await page.getByLabel('按结果筛选').selectOption('FAIL');
  await page.locator('details[open] .mismatch').getByText('0.10', { exact: true }).or(
    page.locator('td.mismatch').filter({ hasText: '0.10' })).first().waitFor();
  assert.ok((await page.locator('article').innerText()).includes('DiscountPolicy'));
  const image = page.getByAltText('TC-ROUND 失败截图');
  await image.scrollIntoViewIfNeeded();
  await image.evaluate(img => img.decode());
  assert.ok(await image.evaluate(img => img.naturalWidth > 0));
  const evidence = new URL(await image.getAttribute('src'), page.url());
  for (const [key, value] of [['caseId', 'TC-STOCK'], ['kind', 'run.json'], ['runId', '../plans'], ['caseId', '']]) {
    const invalid = new URL(evidence);
    invalid.searchParams.set(key, value);
    assert.equal((await fetch(invalid)).status, 404);
  }
  const pendingDownload = page.waitForEvent('download');
  await page.getByText(/下载Playwright 追踪包/).first().click();
  const download = await pendingDownload;
  assert.equal(download.suggestedFilename(), 'trace.zip');
  const data = await readFile(await download.path());
  assert.equal(data.readUInt32LE(), 0x04034b50);
  const group = evidence.searchParams.get('runId').split('/')[0];
  await page.getByText('与其他运行对比').click();
  const baseline = page.getByLabel('对比基线运行');
  const comparison = page.locator('.run-comparison');
  await baseline.selectOption(group + '/defect-repeat');
  await comparison.getByText(/持续失败 1/).waitFor();
  await baseline.selectOption(group + '/baseline');
  await comparison.getByText(/新增失败 1.*持续通过 1.*不可比较 1/).waitFor();
  await comparison.getByText('缺少可比结论').waitFor();
  await comparison.getByText('查看基线运行证据').click();
  await page.locator('article h2').filter({ hasText: '基线版本' }).waitFor();
  await page.getByLabel('按结果筛选').selectOption('FAIL');
  await page.getByLabel('查找运行').fill('baseline');
  await page.getByText('没有匹配的运行记录').waitFor();
  await page.getByLabel('按结果筛选').selectOption('PASS');
  await page.locator('article h2').filter({ hasText: '基线版本' }).waitFor();
  await page.setViewportSize({ width: 375, height: 800 });
  await page.getByText(/订单折扣在合计后舍入/).click();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
  console.log('Archive filters, failed assertions, dependency evidence and mobile layout passed.');
} finally {
  await browser?.close();
  server.close();
}
