import { browserReplay } from './browser-replay.mjs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { portablePresentation } from './portable.mjs';
import { readFile, mkdtemp, unlink, rmdir } from 'node:fs/promises';
import { renderBrowserReport, renderIntegrationReport, renderReplayReport } from './report.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { workbench } from './workbench.mjs';

async function checkIntegrationDownload(page) {
  const pending = page.waitForEvent('download');
  await page.getByRole('link', { name: '下载排序报告与完整依赖表' }).click();
  const file = await pending;
  assert.equal(file.suggestedFilename(), 'integration-order.html');
  const html = await readFile(await file.path(), 'utf8');
  assert.equal(html, renderIntegrationReport());
  const context = await page.context().browser().newContext({ offline: true, viewport: { width: 375, height: 810 } });
  try {
    const report = await context.newPage();
    await report.setContent(html);
    const result = await report.evaluate(() => {
      const graphs = Array.from(document.querySelectorAll('.graph'));
      return graphs.map((table, i) => {
        const rows = [...table.tBodies[0].rows];
        const edges = new Set();
        let cost = 0;
        for (const row of rows) {
          for (const link of row.querySelectorAll('a')) {
            const to = document.getElementById(link.hash.slice(1));
            if (!table.contains(to)) throw Error('Invalid target');
            if (Number(row.cells[0].textContent) < Number(to.cells[0].textContent)) cost++;
            edges.add(row.id + '/' + to.id);
          }
        }
        const dependencies = edges.size;
        const rings = document.querySelectorAll('.rings')[i].tBodies[0].rows;
        for (const ring of rings) {
          const ids = [...ring.querySelectorAll('a')].map(a => a.hash.slice(1));
          if (ids.at(-1) !== ids[0] || ring.querySelectorAll('.pending').length !== 1) throw Error('Invalid ring');
          for (let j = 1; j < ids.length; j++) {
            if (!edges.delete(ids[j - 1] + '/' + ids[j])) throw Error('Missing or reused edge');
          }
        }
        return [rows.length, dependencies, cost, rings.length];
      });
    });
    assert.deepEqual(result, [[387, 879, 115, 115], [104, 438, 32, 32]]);
    assert.ok(await report.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    console.log('Verified offline costs and every cycle against the exported dependency tables.');
  } finally {
    await context.close();
  }
}

async function checkReplay(page, batch) {
  await batch.selectOption('integration-benchmarks');
  const proof = page.locator('.proof-detail');
  await proof.getByText(/115 个互不共边/).waitFor();
  assert.deepEqual(await page.locator('.benchmark-cards b').allTextContents(),
    ['443', '134', '116', '115', '214', '42', '32', '32']);
  assert.equal(await proof.locator('li').count(), 4);
  assert.equal(await proof.locator('.pending-edge').count(), 1);
  await page.getByLabel('选择证明环').selectOption('0');
  assert.equal(await proof.locator('li').count(), 2);
  await page.getByLabel('证明环项目').selectOption('gson');
  assert.equal(await page.getByLabel('选择证明环').locator('option').count(), 32);
  assert.match(await proof.textContent(), /com\.google\.gson/);
  assert.equal(await proof.locator('.pending-edge').count(), 1);
  await page.setViewportSize({ width: 375, height: 810 });
  assert.ok(await page.locator('#lab').evaluate(d => d.scrollWidth <= d.clientWidth));
  console.log('Verified class ordering benchmarks, cycle navigation and mobile layout.');
  await checkIntegrationDownload(page);
  await batch.selectOption('replay-1852');
  const matrix = page.locator('.replay-matrix');
  await matrix.waitFor();
  assert.deepEqual(await matrix.locator('td').allTextContents(), ['0 / 39', '0 / 39', '6 / 45', '0 / 45']);
  const chart = page.locator('.repair-chart');
  const details = page.locator('.repair-details');
  await chart.getByText('45 个方法 · 修复前失败 6 · 修复后失败 0').waitFor();
  assert.equal(await details.locator('code').count(), 6);
  assert.match(await chart.locator('small').last().textContent(), /召回率 100%.*精确率 33.3%.*数量减少 60%/);
  await page.getByLabel('测试方法来源').selectOption('old');
  assert.match(await chart.textContent(), /39 个方法.*召回率 —/);
  assert.equal(await details.locator('code').count(), 0);
  await page.getByLabel('查看方法范围').selectOption('excluded');
  assert.equal(await details.locator('code').count(), 27);
  await page.getByLabel('明细推荐策略').selectOption('full');
  assert.equal(await details.locator('code').count(), 0);
  await page.getByLabel('明细推荐策略').selectOption('file');
  assert.equal(await details.locator('code').count(), 27);
  assert.match(await chart.textContent(), /39 个方法.*召回率 —/);
  await page.getByLabel('测试方法来源').selectOption('added');
  await page.getByLabel('查看方法范围').selectOption('selected');
  assert.equal(await details.locator('code').count(), 6);
  assert.match(await chart.locator('small').last().textContent(), /精确率 100%.*数量减少 0%/);
  assert.equal(await matrix.locator('.has-failures').textContent(), '6 / 45');
  await page.setViewportSize({ width: 375, height: 810 });
  assert.ok(await page.locator('#lab').evaluate(d => d.scrollWidth <= d.clientWidth));
  const pendingDownload = page.waitForEvent('download');
  await page.getByRole('link', { name: '下载完整离线报告' }).click();
  const download = await pendingDownload;
  assert.equal(download.suggestedFilename(), 'LANG-1852.html');
  const html = await readFile(await download.path(), 'utf8');
  assert.equal(html, renderReplayReport());
  const offline = await page.context().browser().newContext({ offline: true, viewport: { width: 375, height: 810 } });
  try {
    const report = await offline.newPage();
    await report.setContent(html);
    assert.equal(await report.locator('script,[src],link').count(), 0);
    assert.equal(await report.locator('.methods tbody tr').count(), 45);
    assert.equal(await report.locator('.methods tbody tr').filter({ hasText: '失败' }).count(), 6);
    assert.equal(await report.locator('table').nth(1).locator('tbody tr').count(), 9);
    assert.equal(await report.locator('table').first().locator('td').nth(4).textContent(), '6 / 45');
    assert.ok(await report.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally {
    await offline.close();
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  console.log('Verified replay cohorts, strategy metrics, method filters and narrow viewport.');
}

async function checkCheckout(page) {
  await page.getByRole('link', { name: /浏览器回归/ }).click();
  const cards = page.locator('.checkout-grid article');
  await cards.first().waitFor();
  assert.equal(await cards.count(), 4);
  assert.equal(await cards.locator('.FAIL').count(), 2);
  assert.equal(await cards.locator('.PASS').count(), 6);
  for (const index of [1, 2]) {
    assert.match(await cards.nth(index).textContent(), /TC-ROUND · FAIL.*0.10 元.*10 分.*TC-NORMAL · PASS/);
  }
  await cards.first().locator('summary').click();
  await cards.first().getByText(/CheckoutServer → CheckoutService → DiscountPolicy/).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

async function checkPortable(browser, page) {
  const pending = page.waitForEvent('download');
  await page.getByText('下载单文件交互演示').click();
  const download = await pending;
  assert.equal(download.suggestedFilename(), 'version-regression.html');
  const dir = await mkdtemp(join(tmpdir(), 'portable-demo-'));
  const file = join(dir, '答辩 演示.html');
  await download.saveAs(file);
  const context = await browser.newContext({ offline: true });
  try {
    assert.equal(await readFile(file, 'utf8'), portablePresentation());
    const demo = await context.newPage();
    demo.setDefaultTimeout(6000);
    const errors = [];
    demo.on('pageerror', e => errors.push(e.message));
    demo.on('request', r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
    await demo.goto(pathToFileURL(file).href);
    await demo.locator('.replay-matrix').waitFor();
    await demo.getByLabel('测试方法来源').selectOption('old');
    assert.match(await demo.locator('.repair-chart').textContent(), /39 个方法.*召回率 —/);
    async function report(expected) {
      const saved = demo.waitForEvent('download');
      await demo.locator('#metrics a[download]').click();
      assert.equal(await readFile(await (await saved).path(), 'utf8'), expected);
    }
    await report(renderReplayReport());
    await demo.getByRole('link', { name: /类集成排序/ }).click();
    await demo.reload();
    await demo.getByLabel('证明环项目').selectOption('gson');
    assert.equal(await demo.locator('.proof-detail .pending-edge').count(), 1);
    await report(renderIntegrationReport());
    await checkCheckout(demo);
    const checkout = renderBrowserReport();
    assert.equal(checkout.match(/<td>FAIL<\/td>/g).length, 4);
    assert.equal(checkout.match(/<td>PASS<\/td>/g).length, 12);
    assert.match(checkout, /<td>0\.09<\/td><td>0\.10<\/td><td>FAIL/);
    await report(checkout);
    for (const change of [
      run => { run.cases[0].status = 'PASS'; },
      run => { run.cases[0].assertions[1].actual = 9; },
      run => { run.path.pop(); }
    ]) {
      const snapshot = browserReplay();
      change(snapshot.runs[1]);
      assert.throws(() => renderBrowserReport(snapshot), assert.AssertionError);
    }
    assert.deepEqual(errors, []);
    console.log('Verified file-based offline demo, navigation and all three embedded downloads.');
  } finally {
    await context.close();
    await unlink(file);
    await rmdir(dir);
  }
}

async function checkPresentation(browser) {
  const server = workbench({ reportsOnly: true });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const page = await browser.newPage({ viewport: { width: 375, height: 810 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => { if (!response.ok()) errors.push(response.url()); });
  try {
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.locator('.replay-matrix').waitFor();
    await checkPortable(browser, page);
    await checkCheckout(page);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.getByRole('link', { name: /类集成排序/ }).click();
    await page.locator('.proof-detail').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.reload();
    await page.locator('.proof-detail').waitFor();
    await page.getByRole('link', { name: /真实缺陷回放/ }).click();
    await page.locator('.replay-matrix').waitFor();
    assert.deepEqual(errors, []);
    console.log('Verified report-only navigation, reload and narrow screen.');
  } finally {
    await page.close();
    server.close();
    server.closeAllConnections();
  }
}

async function main() {
  const server = workbench();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    assert.equal((await fetch(url + '/api/experiments?id=../plans')).status, 400);
    browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
    await checkPresentation(browser);
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    await page.getByText('实验对比', { exact: true }).click();
    const batch = page.locator('#batch');
    const choose = async prefix => batch.selectOption(await batch.locator('option[value^="' + prefix + '"]').first().getAttribute('value'));
    await checkReplay(page, batch);
    if (process.argv.includes('--replay-only')) {
      assert.deepEqual(errors, []);
      return;
    }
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
    if (await batch.locator('option[value^="lang-"]').count()) {
      await choose('lang-');
      await panel.getByText('由失败转为通过　primitive').waitFor();
      await panel.getByText('ClassNotFoundException', { exact: true }).waitFor();
      await page.locator('#sample').selectOption('1');
      await panel.getByText('由失败转为通过　skip').waitFor();
      await panel.getByText('ArithmeticException', { exact: true }).waitFor();
      await page.locator('#sample').selectOption('2');
      await panel.getByText('由失败转为通过　index').waitFor();
      await panel.getByText(/上游 JUnit 复验.*215.*失败 1 → 0/).click();
      await panel.getByText(/nested-class:NoNullElements/).waitFor();
      await panel.getByText(/测试标识集合摘要一致/).waitFor();
      assert.equal(await panel.locator('.dispatch tbody tr').count(), 6);
      assert.ok(await page.locator('#lab').evaluate(d => d.scrollWidth <= d.clientWidth));
    }
    await choose('dispatch-');
    await panel.locator('.dispatch td.FAIL').filter({ hasText: '95' }).first().waitFor();
    await page.locator('#sample').selectOption('1');
    assert.equal(await panel.locator('.dispatch td.FAIL').allTextContents().then(a => a.join(',')), '100,100');
    await panel.getByText(/查看接口候选路径/).click();
    await panel.locator('code').filter({ hasText: /shop.Checkout → shop.Promo.*Checkout.java:3/ }).waitFor();
    await panel.getByRole('button', { name: '目标版三层' }).click();
    await panel.getByText('漏选　Checkout、ReferenceClient').waitFor();
    await panel.getByRole('button', { name: '双版本三层' }).click();
    await panel.getByText('漏选　无').waitFor();
    await page.locator('#sample').selectOption('2');
    await panel.getByText('基线顺序　shop.Promo → shop.DefaultRate').waitFor();
    await panel.getByText('目标顺序　shop.DefaultRate → shop.Promo').waitFor();
    assert.equal(await panel.locator('.dispatch td.FAIL').count(), 2);
    assert.ok(await page.locator('#lab').evaluate(d => d.scrollWidth <= d.clientWidth));
    await choose('junit-');
    await panel.getByText('查看目标运行').click();
    await page.locator('#detail').getByText(/0\.09.*0\.10/).first().waitFor();
    if (process.argv[2]) {
      const id = process.argv[2];
      assert.equal((await fetch(url + '/api/timing?id=../plans')).status, 400);
      const data = await (await fetch(url + '/api/timing?id=' + id)).json();
      await page.getByText('实验对比', { exact: true }).click();
      await batch.selectOption(id);
      const blocks = panel.locator('.timing-round');
      await blocks.nth(1).waitFor({ timeout: 20000 });
      assert.ok(await page.locator('#sample').isHidden());
      for (const [i, row] of data.rounds.entries()) {
        const cells = await blocks.nth(i).locator('tbody tr').last().locator('td').allTextContents();
        const format = ms => (ms > 0 ? '+' : '') + (ms / 1000).toFixed(3) + ' 秒';
        assert.deepEqual(cells, ['差值', format(row.firstDeltaMs), format(row.totalDeltaMs)]);
      }
      assert.ok(await page.locator('#lab').evaluate(d => d.scrollWidth <= d.clientWidth));
      await blocks.nth(1).getByText('查看排序后运行').click();
      await page.locator('#detail').getByText('运行编号　' + data.rounds[1].scheduled.runId).waitFor();
      await page.locator('#detail').getByText(/0\.09.*0\.10/).first().waitFor();
      console.log('Verified measured timing rows and archived failure navigation.');
    }
    assert.deepEqual(errors, []);
    console.log('Verified experiment navigation, missed tests, repair, labels, mobile layout and failure evidence.');
  } finally {
    await browser?.close();
    server.close();
  }
}

await main();
