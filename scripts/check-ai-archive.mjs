import assert from 'node:assert/strict';
import { generate } from './contract-planner.mjs';
import { executeContract } from './contract-runner.mjs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { root } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { pageProfile } from './page-profile.mjs';
import { pageManifest, runPagePair } from './page-runner.mjs';
import { fingerprint } from './plan-format.mjs';
import { freezeContract } from './contract-review.mjs';

const temp = await mkdtemp(join(tmpdir(), 'generated-archive-'));
process.env.VR_GENERATED_ARCHIVE = temp;
const { workbench } = await import('./workbench.mjs');
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
const client = new Client({ name: 'generated-test', version: '1' });
const server = workbench();
try {
  const versions = [0, 1].map(i => {
    const html = '<form id="test"><input type="number" name="n" min="1" max="8">' +
      '<button id="go">Go</button><output id="result"></output></form>' +
      '<script>document.forms[0].onsubmit = e => {e.preventDefault();' +
      ' document.querySelector("output").value=Number(e.target.elements.n.value)+' + i + ';}</script>';
    return { file: 'index.html', sha: String(i).repeat(40), html, hash: fingerprint(html) };
  });
  const profile = await pageProfile(browser, versions, { rules: [
    { id: 'R-1', form: 'test', output: 'result', constant: 0, coefficients: { n: 1 } }
  ] });
  const plan = { objective: '验证输入回显', cases: [{
    id: 'TC-X', title: '变更对照', operation: 0, priority: 'P1', kind: 'boundary', risk: '偏差', input: { n: 8 }
  }] };
  const draft = { version: 1, model: 'mock', projectId: 'example', profile, plan };
  const store = type => new PlanStore(join(temp, type));
  const plans = store('page-plans');
  const snapshot = plans.save({ ...draft, manifest: pageManifest(draft, profile) });
  const second = plans.save({ ...snapshotWithoutId(snapshot), model: 'another' });
  const result = await runPagePair(browser, versions, profile, snapshot, join(temp, 'page-evidence'));
  assert.equal(result.results[0].change, 'NEW_FAILURE');
  const { planId: runId } = store('page-runs').save({ approvedPlan: snapshot.planId,
    time: new Date().toISOString(), result });
  const contractProfile = {
    file: 'openapi.json', contractHash: 'a'.repeat(64), sha: 'b'.repeat(40),
    operations: [{ path: '/lookup', query: profile.operations[0].query,
      expect: { status: 200, required: ['result'], properties: { result: { type: 'integer' } } } }]
  };
  const service = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'POST') {
      const content = service.repaired ? JSON.stringify(plan) : '<b>invalid first model response</b>';
      service.repaired = true;
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
      return;
    }
    res.end(JSON.stringify({ result: false }));
  });
  service.listen(0, '127.0.0.1');
  await once(service, 'listening');
  let contractRun, api;
  try {
    const modelDraft = await generate(contractProfile, { env: {
      VR_PLAN_MODEL: 'mock', VR_PLAN_URL: 'http://127.0.0.1:' + service.address().port
    } });
    api = store('contract-plans').save(freezeContract(modelDraft));
    const response = await executeContract(api, api.profile, service.address().port);
    contractRun = store('contract-runs').save({ approvedPlan: api.planId, time: new Date().toISOString(), result: response });
  } finally {
    service.close();
  }
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, 'scripts', 'agent.mjs')],
    env: { VR_GENERATED_ARCHIVE: temp } }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const http = (suffix, args) => fetch(url + '/api/generated' + suffix + '?' + new URLSearchParams(args));
  const mcp = async (name, args) => client.callTool({ name, arguments: args });
  const list = await mcp('list_generated_plans', {});
  assert.deepEqual(list.structuredContent, await (await http('', {})).json());
  assert.equal(list.structuredContent.total, 3);
  const args = { kind: 'page', planId: snapshot.planId, runId };
  const inspect = values => mcp('inspect_generated_plan', values);
  const detail = (await inspect(args)).structuredContent;
  assert.deepEqual(detail, await (await http('/detail', args)).json());
  assert.deepEqual(detail.run.warnings, []);
  const code = await http('/test-code', args);
  assert.equal(code.status, 200);
  assert.match(code.headers.get('content-disposition'), /attachment/);
  assert.match(await code.text(), /await form\.locator\(.*\)\.fill\("8"\)/);
  assert.equal((await http('/test-code', { kind: args.kind, planId: args.planId })).status, 400);
  const contractArgs = { kind: 'contract', planId: api.planId, runId: contractRun.planId };
  const inspection = (await inspect(contractArgs)).structuredContent;
  assert.deepEqual(inspection, await (await http('/detail', contractArgs)).json());
  assert.equal(inspection.trace.provider, 'LOOPBACK');
  assert.equal(inspection.trace.traceId, api.traceId);
  assert.doesNotMatch(JSON.stringify(inspection), /invalid first model response/);
  assert.equal((await http('/trace', { traceId: '../forbidden' })).status, 400);
  const trace = await (await http('/trace', { traceId: api.traceId })).json();
  assert.deepEqual(trace.replies, ['<b>invalid first model response</b>', JSON.stringify(plan)]);
  assert.equal(inspection.run.rows[0].status, 'FAIL');
  assert.equal(inspection.run.rows[0].checks.at(-1).observed.type, 'boolean');
  const mismatch = { ...args, planId: second.planId };
  assert.equal((await http('/detail', mismatch)).status, 400);
  assert.equal((await inspect(mismatch)).isError, true);
  assert.equal((await http('/image', { runId, name: '0'.repeat(64) + '.png' })).status, 400);
  const page = await browser.newPage({ viewport: { width: 375, height: 800 } });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.getByRole('button', { name: 'AI 测试档案' }).click();
  await page.locator('#generated-plan option').first().waitFor({ state: 'attached' });
  await page.locator('#generated-plan').selectOption(snapshot.planId);
  await page.getByText(/TC-X.*新增失败/).click();
  await page.locator('.evidence-strip img').last().scrollIntoViewIfNeeded();
  await page.waitForFunction(() => [...document.querySelectorAll('.evidence-strip img')].filter(img => img.naturalWidth).length === 4);
  assert.ok(await page.locator('#generated').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.locator('#generated-run').selectOption('');
  await page.getByText(/TC-X.*未执行/).waitFor();
  await page.locator('#generated-kind').selectOption('contract');
  await page.getByText('仅核对契约与本机响应，未验证服务部署版本').waitFor();
  assert.equal(await page.locator('#generated-plan').inputValue(), api.planId);
  await page.getByRole('button', { name: '查看模型原稿与校验记录' }).click();
  await page.getByText('首稿　未通过').click();
  await page.getByText('<b>invalid first model response</b>', { exact: true }).waitFor();
  assert.equal(await page.locator('#generated-result b').count(), 0);
  await page.getByText('修订稿　校验通过').click();
  await page.getByText(/TC-X.*违反契约/).click();
  await page.locator('#generated-result pre').filter({ hasText: '"boolean"' }).first().waitFor();
  // A changed observation for the same SHA must not be presented as a confirmed repair.
  const repeatProfile = await pageProfile(browser, [...versions].reverse(), { rules: profile.operations.map(op => op.rule) });
  const repeated = { version: 1, source: 'REUSED', projectId: 'example', profile: repeatProfile, plan,
    reuse: { planId: snapshot.planId, runId, previous: [{ id: 'TC-X', actual: '10' }], rulesConfirmed: true } };
  const repeatedPlan = plans.save({ ...repeated, manifest: pageManifest(repeated, repeatProfile) });
  const changed = await runPagePair(browser, [...versions].reverse(), repeatProfile, repeatedPlan, join(temp, 'page-evidence'));
  assert.equal(changed.results[0].base.actual, '9');
  assert.equal(changed.results[0].target.actual, '8');
  assert.equal(changed.results[0].change, 'BASE_DRIFT');
  const changedRecord = store('page-runs').save({ approvedPlan: repeatedPlan.planId, time: new Date().toISOString(), result: changed });
  const checked = await inspect({ kind: 'page', planId: repeatedPlan.planId, runId: changedRecord.planId });
  // The simulated drift above used a fictitious historical value (10 instead of 9).
  // The runner reports drift, but the archive must reject this false lineage.
  assert.equal(checked.isError, true);
  assert.match(checked.content[0].text, /复用清单与来源不一致/);
  const duplicated = structuredClone(result);
  duplicated.results[0].repeat.attemptId = duplicated.results[0].target.attemptId;
  const stale = store('page-runs').save({ approvedPlan: snapshot.planId, time: new Date(0).toISOString(), result: duplicated });
  assert.equal((await http('/detail', { ...args, runId: stale.planId })).status, 400);
  const name = result.results[0].target.evidence;
  await writeFile(join(temp, 'page-evidence', name), 'damaged');
  assert.equal((await http('/image', { runId, name })).status, 400);
  assert.ok((await inspect(args)).structuredContent.run.warnings.length);
  assert.equal((await http('/test-code', args)).status, 400);
  await page.locator('#generated-kind').selectOption('page');
  await page.locator('#generated-plan').selectOption(snapshot.planId);
  await page.getByText(/TC-X.*证据不全/).waitFor();
  assert.deepEqual(errors, []);
  console.log('Verified browser screenshots, drafts, contract scope, MCP parity, mismatched plans and damaged evidence.');
} finally {
  await client.close();
  server.close();
  await browser.close();
  await rm(temp, { recursive: true, force: true });
}

function snapshotWithoutId({ planId, ...draft }) {
  return draft;
}
