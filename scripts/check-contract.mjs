import { reviewContract, reviseContract } from './contract-review.mjs';
import { deepseekConfig } from './deepseek-plan.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { git, root } from './runtime.mjs';
import { inspectContract } from './contract-profile.mjs';
import { generate, validatePlan } from './contract-planner.mjs';

const exec = promisify(execFile);
const temp = await mkdtemp(join(tmpdir(), 'vr-projects-'));
const requests = [], prompts = [];
let faulty = true;
let review = false;
const service = createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'POST') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const payload = JSON.parse(raw);
    const [{ query: [param], path }] = JSON.parse(payload.messages[1].content);
    prompts.push({ payload, auth: req.headers.authorization });
    const draft = { objective: '校验 ' + path + ' 的成功响应',
      cases: [param.minimum + 1, param.maximum].map((value, index) => ({
        id: 'TC-' + index, title: '检查 ' + param.name + '=' + value, priority: 'P1',
        risk: '常规与上限输入可能返回不同结构', kind: index ? 'boundary' : 'normal',
        operation: 0, input: { [param.name]: value }
      })) };
    return res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(draft) } }] }));
  }
  requests.push(req.url);
  if (review) {
    res.writeHead(302, { Location: '/unexpected' });
    return res.end();
  }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/books') {
    const limit = Number(url.searchParams.get('limit'));
    return res.end(JSON.stringify({ count: faulty && limit === 20 ? -1 : limit }));
  }
  if (url.pathname === '/weather') {
    const days = Number(url.searchParams.get('days'));
    return res.end(JSON.stringify(faulty && days === 7 ? {} : { city: 'Demo' }));
  }
  res.writeHead(404).end();
});
service.listen(0, '127.0.0.1');
await once(service, 'listening');
const port = String(service.address().port);
const env = { VR_PLAN_URL: 'http://127.0.0.1:' + port + '/v1/chat/completions',
  VR_PLAN_MODEL: 'mock', VR_PLAN_KEY: 'mock-secret' };
try {
  const config = { env: {}, directory: join(temp, 'repo'), approved: true };
  assert.throws(() => deepseekConfig({ ...config, approved: false }), /授权/);
  const dummy = ['sk', 'dummy'].join('-');
  for (const value of [dummy, 'DEEPSEEK_API_KEY="' + dummy + '"']) {
    await writeFile(join(temp, '.env'), value);
    const provider = deepseekConfig(config);
    assert.equal(provider.VR_PLAN_MODEL, 'deepseek-v4-pro');
    assert.equal(provider.VR_PLAN_URL, 'https://api.deepseek.com/chat/completions');
    assert.equal(provider.VR_PLAN_KEY, dummy);
  }
  for (const [path, name, max, property, rule] of [
    ['/books', 'limit', 20, 'count', { type: 'integer', minimum: 0 }],
    ['/weather', 'days', 7, 'city', { type: 'string' }]
  ]) {
    faulty = true;
    const repo = await mkdtemp(join(temp, 'new-'));
    const doc = { openapi: '3.0.3', info: { title: 'PRIVATE', version: '1' },
      paths: { [path]: { get: { description: 'PRIVATE', parameters: [
        { name, in: 'query', required: true, schema: { type: 'integer', minimum: 1, maximum: max } }
      ], responses: { 200: { description: 'OK', content: { 'application/json': { schema: {
        type: 'object', required: [property], properties: { [property]: rule }
      } } } } } } }, '/write': { post: {} }, '/auth': { get: { security: [{ bearer: [] }] } } } };
    git(repo, 'init', '-q');
    await writeFile(join(repo, 'openapi.json'), JSON.stringify(doc));
    git(repo, 'add', 'openapi.json');
    function commit() {
      git(repo, '-c', 'user.email=local@example.invalid', '-c', 'user.name=Test',
        '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'test');
    }
    commit();
    const cli = async (action, ...args) => {
      try {
        const result = await exec(process.execPath, ['scripts/contract-cli.mjs', action, '--repo', repo, ...args],
          { cwd: root, env: { ...process.env, ...env }, windowsHide: true });
        return JSON.parse(result.stdout);
      } catch (error) {
        if (error.code === 2) return { ...JSON.parse(error.stdout), exit: 2 };
        throw error;
      }
    };
    const profile = inspectContract(repo);
    assert.deepEqual((await cli('inspect')).profile, profile);
    assert.equal(profile.operations.length, 1);
    assert.equal(profile.skipped.length, 2);
    await assert.rejects(generate(profile, { env: { ...env, VR_PLAN_URL: 'https://example.invalid/chat' } }), /授权/);
    await assert.rejects(generate(profile, { env: { ...env, VR_PLAN_URL: '' } }), /VR_PLAN_URL/);
    await assert.rejects(generate({ ...profile, operations: [] }, { env }), /受支持接口/);
    const snapshot = await cli('draft');
    assert.equal(requests.length, 0);
    assert.equal(prompts.at(-1).auth, 'Bearer mock-secret');
    assert.doesNotMatch(JSON.stringify(prompts.at(-1).payload), /PRIVATE|mock-secret/);
    assert.doesNotMatch(JSON.stringify(snapshot), /PRIVATE|mock-secret/);
    for (const mutate of [
      item => { item.operation = 10; }, item => { item.input = {}; },
      item => { item.input[name] = max + 1; }, item => { item.kind = 'boundary'; },
      item => { item.command = 'unsupported'; }, item => { item.input[name] = max; },
      item => { item.expect = { status: 500 }; }, item => { item.id = 'TC-1'; }
    ]) {
      const bad = structuredClone(snapshot.plan);
      mutate(bad.cases[0]);
      assert.throws(() => validatePlan(profile, bad));
    }
    assert.throws(() => validatePlan({ ...profile, operations: [...profile.operations, ...profile.operations] },
      snapshot.plan), /未覆盖/);
    const candidate = join(temp, 'candidate.txt');
    await writeFile(candidate, JSON.stringify(snapshot.plan));
    const recognized = await cli('check', '--candidate', candidate);
    assert.equal(recognized.valid, true);
    assert.equal(recognized.review.source, 'CANDIDATE');
    assert.deepEqual(recognized.review.cases, snapshot.manifest);
    await writeFile(candidate, 'bad input');
    const refused = await cli('check', '--candidate', candidate);
    assert.equal(refused.valid, false);
    assert.equal(refused.exit, 2);
    const manifest = await cli('review', '--plan', snapshot.planId);
    assert.equal(manifest.manifestFrozen, true);
    assert.deepEqual(manifest.cases, snapshot.manifest);
    const before = manifest.coverage.inputSampling;
    assert.ok(before.gaps.some(g => g.value === 1));
    const supplemented = await cli('supplement', '--plan', snapshot.planId);
    assert.equal(supplemented.parentPlanId, snapshot.planId);
    assert.deepEqual(supplemented.manifest.slice(0, 2), snapshot.manifest);
    const reviewed = await cli('review', '--plan', supplemented.planId);
    assert.equal(reviewed.coverage.inputSampling.gaps.length, 0);
    assert.equal(reviewed.source, 'SUPPLEMENT');
    assert.ok(reviewed.cases.some(c => c.input[name] === 1));
    assert.equal(requests.length, 0);
    const boundary = manifest.cases[1];
    assert.equal(boundary.requirement.sha, profile.sha);
    assert.equal(boundary.requirement.reference, '#/paths/~1' + path.slice(1) + '/get');
    assert.equal(boundary.steps[0].resource, path + '?' + name + '=' + max);
    assert.deepEqual(boundary.oracle.properties[property], rule);
    assert.equal(boundary.cleanup.policy, 'READ_ONLY');
    assert.ok(boundary.preconditions.length);
    const stale = structuredClone(snapshot);
    stale.manifest[0].steps[0].resource = '/different';
    assert.throws(() => reviewContract(stale, profile), /清单已变化/);
    assert.throws(() => reviseContract(snapshot, profile, { reason: '空修改', plan: snapshot.plan }), /没有变化/);
    const change = { reason: '调整常规输入', plan: structuredClone(snapshot.plan) };
    change.plan.cases[0].input[name] = 3;
    const changes = join(temp, 'changes.json');
    await writeFile(changes, JSON.stringify(change));
    const revised = await cli('revise', '--plan', snapshot.planId, '--changes', changes);
    assert.notEqual(revised.planId, snapshot.planId);
    assert.equal(revised.parentPlanId, snapshot.planId);
    assert.equal(revised.reason, change.reason);
    await assert.rejects(cli('run', '--plan', revised.planId, '--approve', snapshot.planId, '--port', port),
      /审批摘要不匹配/);
    assert.equal(requests.length, 0);
    const afterEdit = await cli('run', '--plan', revised.planId, '--approve', revised.planId, '--port', port);
    assert.equal(afterEdit.rows[0].step.resource, path + '?' + name + '=3');
    assert.deepEqual(requests.splice(0), [path + '?' + name + '=3', path + '?' + name + '=' + max]);
    const run = () => cli('run', '--approve', snapshot.planId, '--port', port);
    const broken = await run();
    assert.equal(broken.exit, 2);
    assert.deepEqual(broken.rows.map(row => row.status), ['PASS', 'FAIL']);
    assert.equal(broken.rows[1].oracleSource, boundary.oracle.source);
    assert.deepEqual(broken.rows[1].step, boundary.steps[0]);
    const failed = broken.rows[1].checks.find(c => !c.pass);
    assert.equal(failed.field, property);
    assert.deepEqual(failed.observed, path === '/books' ? { type: 'number', value: -1 } : 'missing');
    assert.deepEqual(requests.splice(0), [path + '?' + name + '=2', path + '?' + name + '=' + max]);
    faulty = false;
    const fixed = await run();
    assert.deepEqual(fixed.rows.map(row => row.status), ['PASS', 'PASS']);
    assert.equal(fixed.approvedPlan, broken.approvedPlan);
    assert.notEqual(fixed.runId, broken.runId);
    requests.length = 0;
    review = true;
    const redirect = await run();
    assert.deepEqual(redirect.rows.map(row => row.status), ['REVIEW', 'REVIEW']);
    assert.equal(requests.length, 2);
    assert.ok(requests.every(url => !url.includes('unexpected')));
    review = false;
    requests.length = 0;
    commit();
    await assert.rejects(run(), /重新生成计划/);
    assert.equal(requests.length, 0);
    console.log(path, 'verified fresh Git project, no catalog, contract failure and recovery');
  }
  assert.equal(prompts.length, 2);
} finally {
  service.close();
  await rm(temp, { recursive: true, force: true });
}
