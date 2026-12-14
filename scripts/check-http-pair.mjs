import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { git, root, run } from './runtime.mjs';
import { httpPair, pairChange, runPair } from './http-pair.mjs';
import { executeContract } from './contract-runner.mjs';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { PlanStore } from './plans.mjs';

const temp = mkdtempSync(join(tmpdir(), 'http-pair-test-'));
const archive = join(temp, 'archive');
process.env.VR_GENERATED_ARCHIVE = archive;
const { createArchive } = await import('./ai-archive.mjs');
const { workbench } = await import('./workbench.mjs');
const local = join(root, '.local');
const before = () => readdirSync(local).filter(f => f.startsWith('http-pair-'));
const previous = before();
try {
  const entry = 'quota.mjs';
  const schema = { type: 'object', required: ['remaining'], properties: { remaining: { type: 'integer', minimum: 0 } } };
  const doc = { openapi: '3.0.3', paths: { '/quota': { get: {
    parameters: [{ name: 'used', in: 'query', required: true, schema: { type: 'integer', minimum: 0, maximum: 5 } }],
    responses: { 200: { content: { 'application/json': { schema } } } }
  } } } };
  git(temp, 'init', '-q');
  const commit = (source, label) => {
    writeFileSync(join(temp, entry), source);
    writeFileSync(join(temp, 'openapi.json'), JSON.stringify(doc));
    git(temp, 'add', entry, 'openapi.json');
    git(temp, '-c', 'user.name=Test', '-c', 'user.email=local@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', label);
    return git(temp, 'rev-parse', 'HEAD').trim();
  };
  const code = capacity => [
    'let calls = 0;',
    'export default function handle(req, res) {',
    '  if (++calls > 1 || process.env.PRIVATE_SENTINEL) throw Error();',
    '  const used = Number(new URL(req.url, "http://localhost").searchParams.get("used"));',
    '  res.setHeader("Content-Type", "application/json");',
    '  res.end(JSON.stringify({ remaining: ' + capacity + ' - used }));',
    '}'
  ].join('\n');
  const base = commit(code(5), 'base');
  const target = commit(code(4), 'reduce capacity');
  const fixed = commit(code(5), 'restore capacity');
  const failed = commit('throw Error("startup failure")', 'bad start');
  doc.paths['/quota'].get.parameters[0].schema.maximum = 6;
  const drift = commit(code(6), 'changed requirement');
  const options = { base, target, repo: temp, entry };
  assert.throws(() => httpPair({ ...options, target: drift }), /契约不一致/);
  assert.throws(() => httpPair({ ...options, entry: '../outside.mjs' }), /入口/);
  assert.throws(() => httpPair({ ...options, target: base }), /不同/);
  const candidate = join(temp, 'candidate.json');
  writeFileSync(candidate, JSON.stringify({ objective: '检查配额', cases: [2, 5].map(used => ({
    id: 'TC-' + used, title: '使用 ' + used, kind: used === 5 ? 'boundary' : 'normal', risk: '剩余配额非负',
    priority: 'P1', operation: 0, input: { used }
  })) }));
  function cli(from, to, action, ...args) {
    try {
      return JSON.parse(run(process.execPath, ['scripts/http-pair-cli.mjs', action, '--repo', temp, '--base', from,
        '--target', to, '--entry', entry, ...args], { stdio: 'pipe', env: {
          ...process.env, VR_GENERATED_ARCHIVE: archive, PRIVATE_SENTINEL: 'no-child-inheritance'
        } }));
    } catch (e) {
      if (e.status === 2) return { ...JSON.parse(e.stdout), exit: 2 };
      throw Error(e.stderr || e.message);
    }
  }
  const inspect = cli(base, target, 'inspect');
  assert.doesNotMatch(JSON.stringify(inspect.modelPayload), /quota.mjs|remaining:|entryHash/);
  assert.equal(inspect.profile.versions[0].sha, base);
  assert.equal(inspect.candidateSchema.properties.cases.items.oneOf[0].title, '/quota');
  const checked = cli(base, target, 'check', '--candidate', candidate);
  assert.equal(checked.valid, true);
  assert.equal(checked.review.manifestFrozen, false);
  const invalid = join(temp, 'invalid.json');
  writeFileSync(invalid, '{"cases": [], "objective": "invalid"}');
  assert.equal(cli(base, target, 'check', '--candidate', invalid).exit, 2);
  const draft = (a, b) => cli(a, b, 'draft', '--candidate', candidate);
  const start = (a, b, id) => cli(a, b, 'run', '--plan', id, '--approve', id, '--trust-code');
  const snapshot = draft(base, target);
  const id = snapshot.planId;
  assert.deepEqual(cli(base, target, 'review', '--plan', id).cases, snapshot.manifest);
  assert.throws(() => cli(base, target, 'run', '--plan', id, '--approve', id), /trust-code/);
  assert.throws(() => cli(base, target, 'run', '--plan', id, '--trust-code', '--approve', 'a'.repeat(64)), /approve/);
  assert.throws(() => start(target, fixed, id), /变化/);
  const pair = httpPair(options);
  await assert.rejects(executeContract(snapshot, pair.profile, 54321), /端口/);
  pair.files[0] = Buffer.from('unexpected');
  await assert.rejects(runPair(snapshot, pair, { approve: id, trustCode: true }), /文件与计划/);
  const result = start(base, target, id);
  assert.equal(result.exit, 2);
  assert.deepEqual(result.rows.map(r => r.change), ['STILL_PASSING', 'NEW_FAILURE'], JSON.stringify(result.rows[0]));
  const row = result.rows[1];
  assert.equal(row.base.checks.at(-1).observed.value, 0);
  assert.equal(row.target.checks.at(-1).observed.value, -1);
  assert.deepEqual(row.target.checks, row.repeat.checks);
  assert.equal(pairChange({ ...row, repeat: row.base }), 'UNSTABLE');
  assert.equal(pairChange(row, row.base), 'NEW_FAILURE');
  assert.equal(pairChange(row, { ...row.base, checks: [] }), 'BASE_DRIFT');
  assert.equal(pairChange({ ...row, repeat: row.base }, row.target), 'UNSTABLE');
  const retry = draft(target, fixed);
  const repair = start(target, fixed, retry.planId);
  assert.deepEqual(repair.rows.map(r => r.change), ['STILL_PASSING', 'FIXED']);
  const unavailable = start(base, failed, draft(base, failed).planId);
  assert.ok(unavailable.rows.every(r => !r.target.verified && r.change === 'INCONCLUSIVE'));
  const detail = createArchive(archive).detail({ kind: 'contract', planId: id, runId: result.runId });
  assert.deepEqual(detail.run.rows, result.rows);
  assert.deepEqual(detail.versions, result.versions);
  assert.deepEqual(before(), previous);
  const args = { kind: 'contract', planId: id, runId: result.runId };
  const server = workbench();
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const client = new Client({ name: 'http-pair-test', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, 'scripts', 'agent.mjs')],
      env: { VR_GENERATED_ARCHIVE: archive } }));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port;
    const received = (await client.callTool({ name: 'inspect_generated_plan', arguments: args })).structuredContent;
    assert.deepEqual(received, await (await fetch(url + '/api/generated/detail?' + new URLSearchParams(args))).json());
    assert.deepEqual(received.run.rows, result.rows);
    const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
    page.setDefaultTimeout(10000);
    await page.goto(url);
    await page.locator('#generated-open').click();
    await page.locator('#generated-kind').selectOption('contract');
    await page.locator('#generated-plan').selectOption(id);
    await page.getByText(/TC-5.*新增失败/).click();
    await page.getByText(/目标复测.*违反契约/).click();
    await page.locator('#generated-result pre:visible').filter({ hasText: '"value": -1' }).first().waitFor();
    assert.ok(await page.locator('#generated').evaluate(el => el.scrollWidth <= el.clientWidth));
  } finally {
    await client.close();
    server.close();
    await browser.close();
  }
  const runs = new PlanStore(join(archive, 'contract-runs'));
  const { planId: savedId, ...copy } = runs.read(result.runId);
  copy.result.rows[1].repeat = copy.result.rows[1].target;
  const duplicated = runs.save(copy);
  assert.throws(() => createArchive(archive).detail({ ...args, runId: duplicated.planId }), /不一致/);
  console.log('Verified clean HTTP processes per attempt, two Git snapshots, independent failures, recovery and startup errors.');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
