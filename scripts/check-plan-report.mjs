import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import Ajv from 'ajv';
import { chromium } from 'playwright';
import { root } from './runtime.mjs';
import { planReport } from './plan-report.mjs';
import { fingerprint } from './plan-format.mjs';

mkdirSync(join(root, '.local'), { recursive: true });
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
const tmp = mkdtempSync(join(root, '.local', 'plan-example-'));
try {
  const target = join(tmp, 'plan.html');
  const html = planReport();
  assert.doesNotMatch(html, /<script|{{\w+}}|DEEPSEEK_API_KEY|Authorization: Bearer/i);
  writeFileSync(target, html);
  const page = await browser.newPage({ offline: true, viewport: { width: 390, height: 840 } });
  const requests = [], errors = [];
  page.on('request', r => { if (!r.url().startsWith('file:')) requests.push(r.url()); });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(pathToFileURL(target).href);
  assert.equal(await page.locator('tbody tr').count(), 5);
  assert.match(await page.locator('.issue').textContent(), /TC-02.*23 时.*64 \/ 64.*65 \/ 65/s);
  assert.match(await page.locator('code').textContent(), /availability\?hour=23/);
  for (const summary of await page.locator('summary').all()) await summary.click();
  for (const width of [390, 1200]) {
    await page.setViewportSize({ width, height: 840 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  const files = {};
  for (const link of await page.locator('nav a').all()) {
    const wait = page.waitForEvent('download', { timeout: 6000 });
    await link.click();
    const download = await wait;
    files[download.suggestedFilename()] = readFileSync(await download.path(), 'utf8');
  }
  const record = JSON.parse(readFileSync(join(root, 'fixtures/business-study/parking.json'), 'utf8'));
  assert.equal(fingerprint(files['candidate.json']), record.trace.attempts[0].replyHash);
  const accepts = new Ajv().compile(JSON.parse(files['candidate.schema.json']));
  assert.ok(accepts(JSON.parse(files['candidate.json'])));
  assert.equal(JSON.parse(files['rules.json']).rules[0].id, 'RESERVATIONS-1');
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  console.log('Verified offline plan report, observations, mobile layout and three downloads against the frozen reply.');
} finally {
  await browser.close();
  rmSync(tmp, { recursive: true, force: true });
}
