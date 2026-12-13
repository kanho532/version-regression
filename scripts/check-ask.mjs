import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { ask } from './ask.mjs';

const requests = [];
const replies = [];
const server = createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  requests.push({ url: req.url, ...JSON.parse(raw) });
  const content = replies.shift();
  if (content === 'redirect') {
    res.writeHead(307, { Location: '/unexpected' });
    return res.end();
  }
  res.end(JSON.stringify({ choices: [{ message: { content } }] }));
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const env = { VR_LOCAL_MODEL: 'mock', VR_LOCAL_PORT: String(server.address().port) };
try {
  await assert.rejects(ask('问题', {}), /未启用/);
  await assert.rejects(ask('问题', { ...env, VR_LOCAL_PORT: '80@host' }), /端口/);
  await assert.rejects(ask(' ', env), /请输入/);
  assert.equal(requests.length, 0);
  for (const [key, question, tool] of [
    ['checkout', '订单多收多少？', 'inspect_browser_replay'],
    ['repair', 'LANG-1852 修复了哪些失败？', 'inspect_repair_replay'],
    ['ordering', '类集成排序的下界？', 'inspect_integration_benchmark']
  ]) {
    replies.push(key, '模拟解读');
    const result = await ask(question, env);
    assert.equal(result.tool, tool);
    assert.equal(result.answer, '模拟解读');
    assert.equal(result.evidence.source, 'REFERENCE');
    const [route, explain] = requests.splice(0);
    assert.equal(route.url, '/v1/chat/completions');
    assert.equal(route.model, 'mock');
    assert.equal(route.messages[1].content, question);
    assert.deepEqual(JSON.parse(explain.messages[1].content), { question, source: key, evidence: result.evidence });
    if (key === 'checkout') assert.equal(result.evidence.cases[0].stages[1].deltaCents, 1);
    if (key === 'repair') assert.equal(result.evidence.rows.length, 6);
    if (key === 'ordering') assert.equal(result.evidence.projects.length, 2);
  }
  replies.push('run_plan', 'redirect', null);
  await assert.rejects(ask('执行计划', env), /未匹配/);
  await assert.rejects(ask('问题', env), /连接失败/);
  await assert.rejects(ask('问题', env), /格式无效/);
  assert.equal(requests.length, 3);
  console.log('Verified mock local chat, three real MCP evidence sources and rejected invalid routes.');
} finally {
  server.close();
}
