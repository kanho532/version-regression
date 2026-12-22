import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { requestPlan } from './contract-planner.mjs';
import { listModelLogs, readModelLog } from './model-log.mjs';
import { workbench } from './workbench.mjs';

const archive = mkdtempSync(join(tmpdir(), 'vr-apilog-'));
process.env.VR_GENERATED_ARCHIVE = archive;
const mock = createServer(async (req, res) => {
  for await (const _ of req) { /* drain */ }
  res.end(JSON.stringify({
    model: 'mock-test',
    usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
    choices: [{ message: { content: JSON.stringify({ ok: true, code: 'class AgentRegressionTest {}' }) } }]
  }));
});
mock.listen(0, '127.0.0.1');
await once(mock, 'listening');
const server = workbench();
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const res = await requestPlan({ source: 'TEST' }, {
    guidance: 'SYSTEM_PROMPT_CHECK',
    payload: { hello: 'world' },
    recognize: (_, raw) => ({ format: 'json', plan: JSON.parse(raw) })
  }, { env: { VR_PLAN_MODEL: 'mock-test', VR_PLAN_URL: 'http://127.0.0.1:' + mock.address().port + '/v1/chat/completions' }, repair: false });

  const listed = listModelLogs({ source: 'active' });
  assert.equal(listed.total, 1);
  assert.equal(listed.logs[0].traceId, res.traceId);
  assert.equal(listed.logs[0].hasRequest, true);

  const detail = readModelLog({ traceId: res.traceId, source: 'active' });
  assert.equal(detail.request.rounds.length, 1);
  assert.equal(detail.request.rounds[0].body.messages[0].content, 'SYSTEM_PROMPT_CHECK');
  assert.deepEqual(JSON.parse(detail.request.rounds[0].body.messages[1].content), { hello: 'world' });
  assert.match(detail.trace.replies[0], /AgentRegressionTest/);

  const base = 'http://127.0.0.1:' + server.address().port;
  const page = await fetch(base + '/api-log');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /API 发送与返回日志/);
  const listRes = await (await fetch(base + '/api/model-logs?source=active')).json();
  assert.equal(listRes.logs[0].traceId, res.traceId);
  const detailRes = await (await fetch(base + '/api/model-log?source=active&traceId=' + res.traceId)).json();
  assert.equal(detailRes.request.rounds[0].body.messages[0].content, 'SYSTEM_PROMPT_CHECK');
  console.log('Verified API request/response sidecar logging and /api-log endpoints.');
} finally {
  server.close();
  mock.close();
  rmSync(archive, { recursive: true, force: true });
}
