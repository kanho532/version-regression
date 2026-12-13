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

const bounds = boundaryCoverage(profile, [item]);
assert.equal(bounds.ratio, 0.5);
assert.deepEqual(bounds.boundaries.map(b => [b.value, b.caseIds]), [[1, []], [20, ['TC-A']]]);
assert.equal(boundaryCoverage({ operations: [{ query: [] }] }, []).ratio, null);
const single = { operations: [{ query: [{ name: 'limit', type: 'integer', minimum: 20, maximum: 20 }] }] };
assert.equal(boundaryCoverage(single, [item]).total, 1);
const restricted = structuredClone(profile);
restricted.operations[0].query[0].enum = [2, 20];
assert.equal(boundaryCoverage(restricted, [item]).ratio, 1);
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
  assert.equal(result.plan.cases[0].input.limit, 20);
  queue.push(proposal([{ ...item, command: 'unexpected' }]), proposal([item, item]));
  await assert.rejects(generate(profile, { env }), e => {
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
  console.log('Verified strict JSON recognition, field diagnostics, single repair budget and rejection.');
} finally {
  api.close();
}
