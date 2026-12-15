import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { once } from 'node:events';
import { join } from 'node:path';
import { renameSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { root, run } from './runtime.mjs';
import { assemble } from './business-protocol.mjs';
import { PlanStore } from './plans.mjs';

const live = process.argv.includes('--allow-remote');
const { repo, versions, close } = assemble('parking');
process.env.REGRESSION_PROJECTS = join(repo, 'projects.json');
process.env.VR_GENERATED_ARCHIVE = join(repo, 'archive');
writeFileSync(process.env.REGRESSION_PROJECTS, JSON.stringify([{ id: 'parking', repo, catalog: 'fixtures/empty-catalog.json' }]));
const { workbench } = await import('./workbench.mjs');
const server = workbench();
const client = new Client({ name: 'http-flow-test', version: '1' });
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, 'scripts/agent.mjs')],
    env: { REGRESSION_PROJECTS: process.env.REGRESSION_PROJECTS, VR_GENERATED_ARCHIVE: process.env.VR_GENERATED_ARCHIVE } }));
  const mcp = (name, args) => client.callTool({ name, arguments: args }, undefined, { timeout: 180000 });
  const post = (action, body) => fetch(url + '/api/http/' + action, { method: 'POST',
    headers: { Origin: url, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const exactJson = JSON.stringify({ rules: [{ id: 'BOOKING-1', field: 'freeSpaces', path: '/parking/availability',
    constant: 110, coefficients: { hour: -2 } }] });
  const scope = { projectId: 'parking', base: versions.base, target: versions.P3,
    entry: 'parking.mjs', file: 'openapi.json', exactJson };
  const data = await (await post('preview', scope)).json();
  assert.deepEqual(data, (await mcp('preview_http_pair', scope)).structuredContent);
  assert.doesNotMatch(JSON.stringify(data.modelPayload), /BOOKING|constant|coefficients|parking.mjs|reserved/);
  assert.equal((await post('preview', { ...scope, repo })).status, 400);
  assert.equal((await post('preview', { ...scope, entry: '../bad.mjs' })).status, 400);
  assert.equal((await post('preview', { ...scope, exact: 'test.json' })).status, 400);
  const candidate = hour => JSON.stringify({ objective: '核对车位', cases: [
    { id: 'TC-HOUR', title: '查询余位', kind: 'boundary', operation: 0, input: { hour }, priority: 'P1', risk: '边界时刻' }
  ] });
  const request = { ...scope, previewId: data.previewId, candidate: candidate(23) };
  assert.equal((await post('draft', { ...request, exactJson: exactJson.replace('110', '111') })).status, 400);
  const bad = await mcp('draft_http_pair', { ...request, candidate: candidate(24) });
  assert.ok(bad.isError);
  const draft = (await mcp('draft_http_pair', request)).structuredContent;
  assert.equal(draft.origin, 'MCP');
  assert.equal(draft.cases[0].oracle.exact[0].expected, 64);
  const approve = { planId: draft.planId, previewId: draft.previewId, approvedPlan: draft.planId, channel: 'MCP', trustCode: true };
  assert.equal((await post('authorize', { ...approve, trustCode: false })).status, 400);
  assert.equal((await post('authorize', { ...approve, approvedPlan: '0'.repeat(64) })).status, 400);
  const approvals = new PlanStore(join(process.env.VR_GENERATED_ARCHIVE, 'contract-approvals'));
  const expired = approvals.save({ previewId: draft.previewId, approvedPlan: draft.planId, channel: 'MCP',
    trustedCode: true, issuedAt: 1, expiresAt: 2 });
  assert.ok((await mcp('run_approved_http_pair', { planId: draft.planId, approvalId: expired.planId })).isError);
  const page = await browser.newPage({ viewport: { width: 390, height: 840 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(18000);
  await page.goto(url);
  const el = id => page.locator('#' + id);
  await el('generated-open').click();
  await el('generated-kind').selectOption('contract');
  await page.getByRole('button', { name: '审核接口计划' }).click();
  await el('http-read').click();
  await el('http-sources').getByText(/free \+ 1/).waitFor();
  const agree = async () => { await el('http-trust').check(); await el('http-approve').check(); };
  await agree();
  await el('http-grant').click();
  await el('http-ticket').waitFor();
  const grant = JSON.parse(await el('http-ticket').textContent());
  assert.equal(grant.planId, draft.planId);
  assert.equal((await post('execute', grant)).status, 400);
  const [a, b] = await Promise.all([mcp('run_approved_http_pair', grant), mcp('run_approved_http_pair', grant)]);
  const delivered = [a, b].filter(r => !r.isError);
  assert.equal(delivered.length, 1);
  const record = delivered[0].structuredContent;
  assert.equal(record.changes[0].change, 'NEW_FAILURE');
  const details = { kind: 'contract', planId: draft.planId, runId: record.runId };
  const report = (await mcp('inspect_generated_plan', details)).structuredContent;
  assert.equal(report.run.approval.channel, 'MCP');
  assert.equal(report.run.approval.approvalId, grant.approvalId);
  assert.deepEqual(report, await (await fetch(url + '/api/generated/detail?' + new URLSearchParams(details))).json());
  await el('http-close').click();
  await el('inspect-open').click();
  await el('inspect-base').selectOption(scope.base);
  await el('inspect-target').selectOption(scope.target);
  await el('inspect-scan').click();
  await page.getByRole('button', { name: '带入接口回归' }).click();
  await el('http-exact').fill(exactJson);
  await el('http-preview').click();
  await el('http-compose').waitFor();
  assert.deepEqual(JSON.parse(await el('http-payload').textContent()), data.modelPayload);
  const schema = JSON.parse(await el('http-schema').textContent());
  assert.deepEqual(schema, data.candidateSchema);
  assert.doesNotMatch(JSON.stringify(schema), /BOOKING|coefficients|reserved|parking.mjs/);
  const accepts = new Ajv().compile(schema);
  assert.equal(accepts(JSON.parse(candidate(23))), true);
  assert.equal(accepts(JSON.parse(candidate(24))), false);
  assert.equal(await el('http-mode').locator('[value="deepseek"]').textContent(), 'DeepSeek V4.1 Flash');
  await el('http-mode').selectOption('deepseek');
  await el('http-draft').click();
  await el('http-status').getByText(/请先确认外发范围/).waitFor();
  if (live) await el('http-consent').check();
  else {
    await el('http-mode').selectOption('candidate');
    await el('http-candidate').fill(candidate(0));
  }
  const generated = page.waitForResponse(r => r.url() === url + '/api/http/draft', { timeout: 220000 });
  await el('http-draft').click();
  const response = await generated;
  assert.equal(response.status(), 200, (await response.text()).slice(0, 120));
  const first = await response.json();
  await el('http-review').waitFor();
  assert.ok(accepts(JSON.parse(await el('http-edit').inputValue())), JSON.stringify(accepts.errors));
  if (live) {
    assert.equal(first.model, 'deepseek-flash');
    console.log(JSON.stringify({ model: first.model, returnedModel: first.attempts.at(-1).returnedModel, attempts: first.attempts.length, usage: first.usage, count: first.cases.length }));
  } else {
    await agree();
    await page.getByText('调整场景与参数').click();
    await el('http-edit').fill(candidate(23));
    assert.ok(await el('http-run').isDisabled());
    assert.ok(await page.locator('[data-supplement]').first().isDisabled());
    await el('http-revise').click();
    await el('http-manifest').getByText(/来源 .*人工修订/).waitFor();
    assert.ok(!await el('http-approve').isChecked());
  }
  await el('http-run').click();
  await el('http-status').getByText(/先确认代码可信/).waitFor();
  await agree();
  const pending = page.waitForResponse(r => r.url() === url + '/api/http/execute', { timeout: 210000 });
  await el('http-run').click();
  const final = await (await pending).json();
  assert.ok(final.runId, JSON.stringify(final));
  if (!live) assert.notEqual(final.planId, first.planId);
  await page.waitForFunction(id => document.getElementById('generated-run').value === id, final.runId);
  const inputs = live ? first.cases : [{ id: 'TC-HOUR', input: { hour: 23 } }];
  assert.deepEqual(final.changes, inputs.map(({ id, input }) =>
    ({ id, change: input.hour === 23 ? 'NEW_FAILURE' : 'STILL_PASSING' })));
  const hit = inputs.some(item => item.input.hour === 23);
  if (live) console.log('P3 ' + (hit ? 'detected' : 'missed'));
  await el('generated-result').getByText(hit ? /新增失败/ : /持续通过/).first().waitFor();
  assert.ok(await el('generated').evaluate(d => d.scrollWidth <= d.clientWidth));
  if (!live) {
    const git = (...args) => run('git', ['-C', repo, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', ...args]).trim();
    const fixed = git('commit-tree', versions.base + '^{tree}', '-p', versions.P3, '--no-gpg-sign', '-m', 'Restore formula');
    git('update-ref', 'refs/heads/fixed', fixed);
    const reuse = { planId: final.planId, runId: final.runId, target: fixed, confirmRules: true };
    for (const extra of [{ confirmRules: false }, { target: versions.P3 }, { runId: record.runId }, { candidate: candidate(0) }])
      assert.equal((await post('reuse', { ...reuse, ...extra })).status, 400);
    const restored = (await mcp('reuse_http_pair', reuse)).structuredContent;
    assert.equal(restored.source, 'REUSED');
    assert.equal(restored.origin, 'MCP');
    assert.equal(restored.versions[0].sha, versions.P3);
    assert.deepEqual(restored.cases[0].oracle, draft.cases[0].oracle);
    assert.equal(restored.reuse.previous[0].checks.at(-1).observed, 65);
    assert.ok((await mcp('run_approved_http_pair', { ...grant, planId: restored.planId })).isError);
    await page.getByRole('button', { name: '选择新目标' }).click();
    await page.getByLabel('复用目标提交').selectOption(fixed);
    const reuseButton = page.getByRole('button', { name: '生成复用清单' });
    await reuseButton.click();
    await page.getByText('请选择新目标并核对业务规则。').waitFor();
    await page.getByLabel('已核实原业务规则在新目标仍然适用').check();
    await reuseButton.click();
    await el('http-manifest').getByText('复用来源 ' + final.planId).waitFor();
    assert.ok(!await el('http-trust').isChecked());
    await agree();
    const fixedRun = page.waitForResponse(r => r.url() === url + '/api/http/execute');
    await el('http-run').click();
    const rerun = await (await fixedRun).json();
    assert.deepEqual(rerun.changes, [{ id: 'TC-HOUR', change: 'FIXED' }]);
    await el('generated-result').getByText(/TC-HOUR.*已修复/).click();
    await el('generated-result').getByText(/历史目标观察.*违反契约/).click();
    const audit = { kind: 'contract', planId: rerun.planId, runId: rerun.runId };
    const history = (await mcp('inspect_generated_plan', audit)).structuredContent;
    assert.deepEqual(history.reuse, restored.reuse);
    assert.equal(history.run.rows[0].target.checks.at(-1).observed, 64);
    assert.equal(history.run.approval.channel, 'WORKBENCH');
    const original = join(process.env.VR_GENERATED_ARCHIVE, 'contract-runs', final.runId + '.json');
    renameSync(original, original + '.broken');
    assert.ok((await mcp('inspect_generated_plan', audit)).isError);
    assert.equal((await post('review', { planId: rerun.planId })).status, 400);
    console.log('Verified HTTP reuse across a repair, approval renewal and rejection of missing source evidence.');
  }
  assert.deepEqual(errors, []);
  console.log('Verified HTTP planning, separate approvals, live Git snapshots, MCP parity, single-use grants and browser evidence.');
} finally {
  await client.close();
  await browser.close();
  server.close();
  close();
}
