import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { workbench } from './workbench.mjs';

const server = workbench();
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const url = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  assert.equal((await fetch(url + '/api/experiments?id=../plans')).status, 400);
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  await page.getByText('实验对比', { exact: true }).click();
  const batch = page.locator('#batch');
  const choose = async prefix => batch.selectOption(await batch.locator('option[value^="' + prefix + '"]').first().getAttribute('value'));
  await choose('junit-');
  const panel = page.locator('#metrics');
  await panel.getByText(/新增失败.*TC-ROUND/).waitFor();
  await panel.getByRole('button', { name: '双版本一层' }).click();
  await panel.getByText(/漏选　TC-ROUND/).waitFor();
  await page.locator('#sample').selectOption('1');
  await panel.getByText(/已修复　TC-ROUND/).waitFor();
  assert.equal(await panel.locator('tbody tr').first().locator('td').nth(2).textContent(), '—');
  await choose('batch-');
  await panel.getByText(/^应复测/).waitFor();
  assert.equal(await panel.locator('tbody tr').count(), 7);
  await page.setViewportSize({ width: 375, height: 810 });
  assert.ok(await page.locator('#lab').evaluate(d => d.scrollWidth <= d.clientWidth));
  await choose('junit-');
  await panel.getByText('查看目标运行').click();
  await page.locator('#detail').getByText(/0\.09.*0\.10/).first().waitFor();
  assert.deepEqual(errors, []);
  console.log('Verified experiment navigation, missed tests, repair, labels, mobile layout and failure evidence.');
} finally {
  await browser?.close();
  server.close();
}
