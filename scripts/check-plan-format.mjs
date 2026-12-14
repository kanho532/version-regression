import { subjects, profile as scalarProfile } from './scalar-protocol.mjs';
import Ajv from 'ajv';
import { candidateSchema } from './proposal.mjs';
import { readTrace, checkTrace } from './plan-trace.mjs';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boundaryCoverage } from './contract-review.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { generate, recognizePlan } from './contract-planner.mjs';

const profile = { operations: [{ path: '/books',
  query: [{ name: 'limit', required: true, type: 'integer', minimum: 1, maximum: 20 }],
  expect: { status: 200, required: ['count'], properties: { count: { type: 'integer', minimum: 0 } } }
}] };
const item = { id: 'TC-A', title: '标题里的括号 { "a": [] }', priority: 'P1',
  risk: '分页上限', kind: 'boundary', operation: 0, input: { limit: 20 } };
const proposal = cases => JSON.stringify({ objective: '图书查询', cases });
const raw = proposal([item]);
const block = '\u0060'.repeat(3);
const fenced = block + 'json\n' + raw + '\n' + block;
assert.equal(recognizePlan(profile, fenced).format, 'FENCED_JSON');
assert.deepEqual(recognizePlan(profile, raw).plan.cases, [item]);
for (const value of [raw + raw, '说明 ' + raw, fenced + fenced, '[{}]', '',
  raw.replace('"limit":20', '"limit":19,"l\\u0069mit":20'),
  raw.replace('"limit":20', '"__proto__":0,"limit":20'),
  proposal([{ ...item, expect: 200 }]), proposal([{ ...item, input: { limit: '20' } }])
]) assert.throws(() => recognizePlan(profile, value));

const ajv = new Ajv();
for (const id of ['business-study/parking', 'business-study/museum', 'scalar-study/numbers', 'scalar-study/calendar']) {
  const record = JSON.parse(readFileSync(new URL('../fixtures/' + id + '.json', import.meta.url), 'utf8'));
  const { plan, profile, model } = record.result ?? { ...record, profile: scalarProfile(subjects[id.split('/')[1]]) };
  const check = ajv.compile(candidateSchema(profile));
  assert.equal(model, 'deepseek-v4-pro');
  assert.ok(check(plan), id + ' ' + JSON.stringify(check.errors));
  assert.deepEqual(recognizePlan(profile, JSON.stringify(plan)).plan, plan);
  const changed = structuredClone(plan);
  changed.cases[0].oracle = 'approved';
  assert.ok(!check(changed));
  assert.throws(() => recognizePlan(profile, JSON.stringify(changed)));
}
console.log('Verified project schemas against four archived DeepSeek plans and rejected model-authored oracles.');
const accepts = ajv.compile(candidateSchema(profile));
assert.equal(accepts(JSON.parse(raw)), true);
for (const change of [{ input: {} }, { input: { limit: 2 } }, { input: { limit: 21 } },
  { input: { limit: 20, other: 2 } }, { operation: 1 }, { command: 'no' }, { priority: 'P3' }]) {
  const candidate = proposal([{ ...item, ...change }]);
  assert.equal(accepts(JSON.parse(candidate)), false);
  assert.throws(() => recognizePlan(profile, candidate));
}
const several = { operations: [...profile.operations, { path: '/shelves',
  query: [{ name: 'order', type: 'string', enum: ['asc','desc','asc'] }] }] };
const acceptsBoth = ajv.compile(candidateSchema(several));
const shelf = { ...item, id: 'TC-B', kind: 'normal', operation: 1, input: {} };
assert.ok(acceptsBoth(JSON.parse(proposal([item, shelf]))));
assert.ok(!acceptsBoth(JSON.parse(proposal([item, { ...shelf, input: { order: 'other' } }]))));
assert.ok(!acceptsBoth(JSON.parse(proposal([item, item]))));
assert.ok(!acceptsBoth(JSON.parse(proposal([item, { ...shelf, kind: 'boundary' }]))));
assert.ok(accepts(JSON.parse(proposal([item, item]))));
assert.throws(() => recognizePlan(several, proposal([item, item, { ...item, operation: 9 }])), error => {
  assert.equal(error.issues.length, 5);
  assert.match(error.message, /编号重复.*请求重复.*未知接口.*未覆盖接口/);
  return true;
});
assert.equal(candidateSchema({ operations: [] }), false);
assert.equal(candidateSchema({ operations: Array(25).fill(profile.operations[0]) }), false);
const bounds = boundaryCoverage(profile, [item]);
assert.equal(bounds.ratio, 0.5);
assert.deepEqual(bounds.boundaries.map(b => [b.value, b.caseIds]), [[1, []], [20, ['TC-A']]]);
assert.equal(boundaryCoverage({ operations: [{ query: [] }] }, []).ratio, null);
const single = { operations: [{ query: [{ name: 'limit', type: 'integer', minimum: 20, maximum: 20 }] }] };
assert.equal(boundaryCoverage(single, [item]).total, 1);
const restricted = structuredClone(profile);
restricted.operations[0].query[0].enum = [2, 20];
assert.equal(boundaryCoverage(restricted, [item]).ratio, 1);
const temp = mkdtempSync(join(tmpdir(), 'trace-test-'));
process.env.VR_GENERATED_ARCHIVE = temp;
const calls = [], queue = [];
const api = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  calls.push(JSON.parse(body));
  const content = queue.shift();
  if (content === undefined) return res.writeHead(503).end();
  res.end(JSON.stringify({ choices: [{ message: { content } }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }));
});
api.listen(0, '127.0.0.1');
await once(api, 'listening');
const env = { VR_PLAN_MODEL: 'mock', VR_PLAN_URL: 'http://127.0.0.1:' + api.address().port };
try {
  const invalid = proposal([{ ...item, input: { limit: 21 } }]);
  queue.push(invalid, fenced);
  const result = await generate(profile, { env });
  assert.equal(calls.length, 2);
  const history = calls[1].messages;
  assert.equal(history.at(-2).content, invalid);
  assert.match(JSON.parse(history.at(-1).content).issues[0], /cases\[0\]\.input.*limit/);
  assert.deepEqual(result.attempts.map(a => a.accepted), [false, true]);
  assert.equal(result.attempts[1].format, 'FENCED_JSON');
  assert.equal(result.usage.total_tokens, 30);
  const trace = readTrace(result.traceId);
  assert.deepEqual(trace.replies, [invalid, fenced]);
  assert.equal(trace.provider, 'LOOPBACK');
  assert.equal(trace.outcome, 'ACCEPTED');
  assert.equal(trace.attempts[0].requestHash, trace.promptHash);
  assert.notEqual(trace.attempts[1].requestHash, trace.promptHash);
  assert.equal(checkTrace(result).traceId, result.traceId);
  assert.throws(() => checkTrace({ ...result, plan: {} }), /不一致/);
  assert.throws(() => readTrace('../other'), /无效/);
  writeFileSync(join(temp, 'model-traces', result.traceId + '.json'), '{}');
  assert.throws(() => readTrace(result.traceId), /摘要/);
  assert.equal(result.plan.cases[0].input.limit, 20);
  queue.push(proposal([{ ...item, command: 'unexpected' }]), proposal([item, item]));
  await assert.rejects(generate(profile, { env }), e => {
    assert.equal(readTrace(e.traceId).outcome, 'REJECTED');
    assert.equal(readTrace(e.traceId).replies.length, 2);
    assert.match(e.attempts[0].issues[0], /cases\[0\].*command/);
    assert.match(e.attempts[1].issues[0], /cases\[1\]\.id/);
    return true;
  });
  assert.equal(calls.length, 4);
  queue.push(invalid);
  await assert.rejects(generate(profile, { env, repair: false }), /未通过校验/);
  assert.equal(calls.length, 5);
  await assert.rejects(generate(profile, { env }), /503/);
  assert.equal(calls.length, 6);
  queue.push(invalid);
  await assert.rejects(generate(profile, { env }), error => {
    const failed = readTrace(error.traceId);
    assert.equal(failed.outcome, 'PROVIDER_ERROR');
    assert.deepEqual(failed.replies, [invalid, null]);
    assert.equal(failed.attempts[1].httpStatus, 503);
    return true;
  });
  queue.push('do not store dummy-token');
  await assert.rejects(generate(profile, { env: { ...env, VR_PLAN_KEY: 'dummy-token' } }), error => {
    const redacted = readTrace(error.traceId);
    assert.deepEqual(redacted.replies, [null]);
    assert.doesNotMatch(JSON.stringify(redacted), /dummy-token/);
    assert.equal(redacted.attempts.length, 1);
    return true;
  });
  console.log('Verified strict JSON recognition, field diagnostics, single repair budget and rejection.');
} finally {
  api.close();
  rmSync(temp, { recursive: true, force: true });
}
