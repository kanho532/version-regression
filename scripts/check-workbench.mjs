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
  const selected = await page.locator('.test-case > summary .badge:not(.NOT_SELECTED)').count();
  assert.equal(await page.locator('.donut strong').textContent(), String(selected));
  const selector = page.getByLabel('筛选用例状态');
  await selector.selectOption('FAIL');
  assert.equal(await page.locator('.test-case:visible').count(), 1);
  assert.ok(await page.locator('.test-case:visible td.mismatch').first().isVisible());
  await selector.selectOption('');
  await page.locator('.references summary').click();
  await page.getByRole('button', { name: '复制测试计划' }).waitFor();
  for (const width of [320, 390, 431, 580, 641, 741, 820, 960, 1041, 1101, 1241, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll('.mast nav,.statistics,.references')].every(el => el.scrollWidth <= el.clientWidth)),
      'Unexpected overflow at ' + width);
  }
  await page.locator('.references summary').click();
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
  await page.getByText('同一提交的重复运行').click();
  const repeats = page.locator('.repeat-results');
  await repeats.getByText(/TC-ROUND · 重复失败/).click();
  await repeats.getByRole('button', { name: group + '/defect-repeat', exact: true }).waitFor();
  assert.equal(await repeats.getByText(group + '/baseline').count(), 0);
  await repeats.getByText(/TC-NORMAL · 重复通过/).waitFor();
  await repeats.getByText(/TC-STOCK · 可比结果不足/).waitFor();
  await page.getByText('同一提交的重复运行').click();
  await page.getByText('与其他运行对比').click();
  const baseline = page.getByLabel('对比基线运行');
  const comparison = page.locator('.run-comparison');
  await baseline.selectOption(group + '/defect-repeat');
  await comparison.getByText(/持续失败 1/).waitFor();
  await baseline.selectOption(group + '/baseline');
  await comparison.getByText(/新增失败 1.*持续通过 1.*不可比较 1/).waitFor();
  await comparison.getByText('缺少可比结论').waitFor();
  const link = comparison.getByText('下载离线对比报告（HTML）');
  const pendingReport = page.waitForEvent('download');
  await link.click();
  const report = await pendingReport;
  const offline = await browser.newPage({ offline: true, viewport: { width: 375, height: 800 } });
  await offline.setContent(await readFile(await report.path(), 'utf8'));
  assert.equal(await offline.title(), '版本回归对比报告');
  const content = await offline.locator('body').innerText();
  for (const expected of [group + '/baseline', group + '/defect-first', 'TC-ROUND · 新增失败',
    '缺少可比结论', '0.09', '0.10']) assert.ok(content.includes(expected), expected);
  assert.ok(await offline.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await offline.close();
  const invalidReport = new URL(await link.getAttribute('href'), page.url());
  invalidReport.searchParams.set('baseRun', invalidReport.searchParams.get('targetRun'));
  assert.equal((await fetch(invalidReport)).status, 400);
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
  if (process.argv[2]) {
    await page.getByLabel('按结果筛选').selectOption('');
    await page.getByLabel('查找运行').fill(process.argv[2]);
    await page.locator('article').getByText('运行编号　' + process.argv[2]).waitFor();
    if (process.argv.includes('--scheduled')) {
      await page.getByText(/执行前排序 · 新增覆盖行优先/).click();
      if (process.argv.includes('--legacy-schedule')) {
        const replay = page.locator('.schedule-replay');
        await replay.getByText(/首个新增失败.*无法完整比较/).waitFor();
        assert.doesNotMatch(await replay.locator('[aria-live]').innerText(), /其中新增/);
      }
      assert.deepEqual(await page.locator('.schedule li').evaluateAll(nodes =>
        nodes.map(n => n.textContent.split('　')[0])), ['TC-ROUND', 'TC-STOCK', 'TC-NORMAL']);
      await page.getByText(/执行前排序 · 新增覆盖行优先/).click();
    }
    await page.getByText('用例优先级回放').click();
    await page.getByText(/新增覆盖行优先.*平均 100%/).click();
    await page.locator('.priority').getByText(/TC-ROUND.*新增 2 行/).filter({ visible: true }).waitFor();
    await page.getByText('用例优先级回放').click();
    await page.getByText('TC-STOCK', { exact: false }).filter({ visible: true }).first().click();
    await page.getByText('单用例变更行覆盖率 · 0%（0/2）').click();
    await page.getByText(/第 9 行 · 未覆盖/).waitFor();
    await page.getByText('单用例变更行覆盖率 · 100%（2/2）').first().click();
    await page.getByText(/第 9 行 · 已覆盖/).first().waitFor();
  }
  await page.getByLabel('查找运行').fill('no-such-record-0000000000000000000000');
  await page.getByRole('button', { name: '清除筛选' }).click();
  assert.equal(await page.getByLabel('查找运行').inputValue(), '');
  assert.equal(await page.getByLabel('按结果筛选').inputValue(), '');
  assert.deepEqual(errors, []);
  console.log('Archive filters, failed assertions, dependency evidence and mobile layout passed.');
} finally {
  await browser?.close();
  server.close();
}
