import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { git, root } from './runtime.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const temp = await mkdtemp(join(tmpdir(), 'page-flow-'));
const live = process.argv.includes('--allow-remote');
process.env.REGRESSION_PROJECTS = join(temp, 'projects.json');
process.env.VR_GENERATED_ARCHIVE = join(temp, 'archive');
const { workbench } = await import('./workbench.mjs');
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
const server = workbench();
try {
  await writeFile(process.env.REGRESSION_PROJECTS, JSON.stringify([{ id: 'delivery', repo: temp, catalog: 'fixtures/empty-catalog.json' }]));
  git(temp, 'init', '-q');
  async function commit(extra, max = 8) {
    await writeFile(join(temp, 'index.html'), `<!doctype html><meta charset="utf-8">
    <form id="quote"><label>箱数<input type="number" name="boxes" min="1" max="${max}"></label>
    <button type="submit" id="calculate">计算</button><output id="amount"></output></form>
    <script>document.forms[0].onsubmit = e => {
      e.preventDefault();
      const n = Number(e.target.elements.boxes.value);
      document.querySelector('output').textContent = String(10 + n * 3 + (n === 8 ? ${extra} : 0));
    };</script>`);
    git(temp, 'add', 'index.html');
    git(temp, '-c', 'user.name=Test', '-c', 'user.email=local@example.invalid', '-c', 'commit.gpgsign=false',
      'commit', '-qm', 'delivery-' + extra);
    return git(temp, 'rev-parse', 'HEAD').trim();
  }
  const base = await commit(0), target = await commit(1);
  const fixed = await commit(0);
  const changed = await commit(0, 9);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const post = (path, data) => fetch(url + '/api/page/' + path, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: url }, body: JSON.stringify(data) });
  const scope = { base, target, projectId: 'delivery', file: 'index.html' };
  assert.equal((await post('preview', { ...scope, repo: temp })).status, 400);
  assert.equal((await post('draft', { ...scope, previewId: 'a'.repeat(64), mode: 'deepseek' })).status, 400);
  const mcp = new Client({ name: 'page-preview', version: '1' });
  try {
    await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, 'scripts', 'agent.mjs')],
      env: { REGRESSION_PROJECTS: process.env.REGRESSION_PROJECTS, VR_GENERATED_ARCHIVE: process.env.VR_GENERATED_ARCHIVE,
        PLAYWRIGHT_CHANNEL: process.env.PLAYWRIGHT_CHANNEL ?? '' } }));
    const preview = await mcp.callTool({ name: 'preview_page_pair', arguments: scope });
    assert.deepEqual(preview.structuredContent, await (await post('preview', scope)).json());
    assert.equal(preview.structuredContent.profile.operations.length, 0);
  } finally {
    await mcp.close();
  }
  await page.goto(url);
  const el = id => page.locator('#page-' + id);
  await page.locator('#generated-open').click();
  await el('start').click();
  await el('base').selectOption(base);
  await el('target').selectOption(target);
  await el('discover').click();
  await page.getByLabel('规则编号', { exact: true }).fill('DELIVERY-4');
  await page.getByLabel('固定值', { exact: true }).fill('10');
  await page.getByLabel(/boxes 的系数/).fill('3');
  await el('preview').click();
  await el('payload').waitFor();
  assert.doesNotMatch(await el('payload').textContent(), /DELIVERY|constant|coefficients|script/);
  assert.ok(await el('flow').evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth));
  assert.equal(await el('mode').locator('[value="deepseek"]').textContent(), 'DeepSeek V4.1 Flash');
  await el('mode').selectOption('deepseek');
  await el('draft').click();
  await el('status').getByText(/确认外发/).waitFor();
  if (live) {
    await el('authorize').check();
  } else {
    await el('mode').selectOption('candidate');
    await el('candidate').fill(JSON.stringify({ objective: '检查配送费', cases: [
      { id: 'TC-TYPICAL', title: '三箱配送', kind: 'normal', priority: 'P1', risk: '常规金额', operation: 0, input: { boxes: 3 } }
    ] }));
  }
  const generated = page.waitForResponse(r => r.url() === url + '/api/page/draft', { timeout: 200000 });
  await el('draft').click();
  const response = await generated;
  assert.equal(response.status(), 200, (await response.text()).slice(0, 140));
  let draft = await response.json();
  if (live) {
    assert.match(draft.traceId, /^[a-f0-9]{64}$/);
    await el('manifest').getByRole('button', { name: '查看模型原稿与校验记录' }).click();
    await el('manifest').getByText(/首稿/).first().click();
    await el('manifest').locator('pre').filter({ hasText: 'objective' }).first().waitFor();
    const trace = await (await fetch(url + '/api/generated/trace?traceId=' + draft.traceId)).json();
    assert.equal(trace.provider, 'DEEPSEEK');
    assert.equal(trace.model, 'deepseek-flash');
    assert.equal(draft.model, trace.model);
    assert.equal(trace.outcome, 'ACCEPTED');
    assert.deepEqual(trace.usage, draft.usage);
    console.log('Verified original content and model archive for live request.', trace.durationMs);
  } else {
    const original = draft;
    assert.equal(draft.sampling.gaps.length, 7);
    assert.ok(!original.manifest.some(c => c.input.boxes === 8));
    assert.equal((await post('supplement', { planId: draft.planId, previewId: 'b'.repeat(64) })).status, 400);
    await el('approve').check();
    const supplement = page.waitForResponse(r => r.url() === url + '/api/page/supplement');
    await page.getByRole('button', { name: /本地补充 7 条/ }).click();
    draft = await (await supplement).json();
    await el('manifest').getByText(/计划取样 8\/8/).waitFor();
    assert.ok(!await el('approve').isChecked());
    assert.notEqual(draft.planId, original.planId);
    assert.equal(draft.model, 'SUPPLEMENT');
    assert.equal(draft.sampling.gaps.length, 0);
    assert.deepEqual(draft.manifest[0], original.manifest[0]);
    const details = await (await fetch(url + '/api/generated/detail?kind=page&planId=' + draft.planId)).json();
    assert.equal(details.parentPlanId, original.planId);
    assert.deepEqual(details.sampling, draft.sampling);
    assert.equal(details.run, undefined);
  }
  assert.ok(draft.manifest.some(c => c.oracle.expected === '34'));
  await el('execute').click();
  await el('status').getByText(/确认执行/).waitFor();
  const mismatch = await post('execute', { planId: draft.planId, approvedPlan: '0'.repeat(64), previewId: '1'.repeat(64) });
  assert.equal(mismatch.status, 400);
  await el('approve').check();
  const running = page.waitForResponse(r => r.url() === url + '/api/page/execute', { timeout: 90000 });
  await el('execute').click();
  const executed = await running;
  assert.equal(executed.status(), 200, (await executed.text()).slice(0, 140));
  const { runId } = await executed.json();
  await page.locator('#generated-result').getByText(/新增失败/).first().click();
  assert.equal(await page.locator('#generated-run').inputValue(), runId);
  assert.equal(await page.locator('#generated-plan').inputValue(), draft.planId);
  await page.getByText(/目标复测.*35/).first().waitFor();
  const inherit = { planId: draft.planId, runId, target: fixed, confirmRules: true };
  assert.equal((await post('reuse', { ...inherit, confirmRules: false })).status, 400);
  assert.equal((await post('reuse', { ...inherit, runId: '0'.repeat(64) })).status, 400);
  const drift = await post('reuse', { ...inherit, target: changed });
  assert.equal(drift.status, 400);
  assert.match((await drift.json()).error, /输入范围/);
  await page.getByRole('button', { name: '选择新目标' }).click();
  await page.getByLabel('复用目标提交').selectOption(fixed);
  await page.getByLabel(/已核实原业务规则/).check();
  const ready = page.waitForResponse(r => r.url() === url + '/api/page/reuse');
  await page.getByRole('button', { name: '生成复用清单' }).click();
  const reused = await (await ready).json();
  assert.deepEqual(reused.manifest, draft.manifest);
  assert.notEqual(reused.planId, draft.planId);
  assert.deepEqual(reused.versions.map(v => v.sha), [target, fixed]);
  const bad = await post('execute', { planId: reused.planId, previewId: reused.previewId, approvedPlan: draft.planId });
  assert.equal(bad.status, 400);
  await page.getByRole('button', { name: '运行复用计划' }).click();
  await page.getByText('请确认新计划后再执行。').waitFor();
  await page.getByLabel(/确认以上新计划/).check();
  const rerun = page.waitForResponse(r => r.url() === url + '/api/page/execute', { timeout: 90000 });
  await page.getByRole('button', { name: '运行复用计划' }).click();
  const replay = await (await rerun).json();
  assert.equal(replay.planId, reused.planId, JSON.stringify(replay));
  await page.locator('#generated-result').getByText(/已修复/).first().click();
  await page.getByText('历史目标实测 35').waitFor();
  const query = new URLSearchParams({ kind: 'page', planId: replay.planId, runId: replay.runId });
  const report = await (await fetch(url + '/api/generated/detail?' + query)).json();
  assert.equal(report.reuse.runId, runId);
  assert.equal(report.reuse.planId, draft.planId);
  assert.equal(report.usage, undefined);
  const repair = report.run.rows.find(r => r.change === 'FIXED');
  if (!live) assert.match(repair.id, /^TC-AUTO-/);
  assert.deepEqual([repair.previousActual, repair.base.actual, repair.target.actual], ['35', '35', '34']);
  assert.ok(report.run.rows.every(r => ['FIXED', 'STILL_PASSING'].includes(r.change)));
  assert.equal(repair.baseRepeat.actual, '35');
  assert.equal(repair.repeat.actual, '34');
  const parent = join(process.env.VR_GENERATED_ARCHIVE, 'page-runs', runId + '.json');
  await rename(parent, parent + '.detached');
  assert.equal((await fetch(url + '/api/generated/detail?' + query)).status, 400);
  assert.equal((await post('execute', { planId: reused.planId, previewId: reused.previewId, approvedPlan: reused.planId })).status, 400);
  await rename(parent + '.detached', parent);
  assert.ok(await page.locator('#generated').evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth));
  await el('start').click();
  assert.ok(await el('review').isHidden());
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ model: draft.model, count: draft.manifest.length, usage: draft.usage, runId }));
  console.log('Verified preview, consent, review, dual execution, recheck and evidence navigation.');
} finally {
  server.close();
  await browser.close();
  await rm(temp, { recursive: true, force: true });
}
