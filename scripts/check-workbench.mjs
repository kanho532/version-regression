import assert from 'node:assert/strict';
import { once } from 'node:events';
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
