import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { root } from './runtime.mjs';

const sources = new Map([
  ['checkout', 'inspect_browser_replay'],
  ['repair', 'inspect_repair_replay'],
  ['ordering', 'inspect_integration_benchmark']
]);

async function chat(port, model, system, content) {
  let response;
  try {
    response = await fetch('http://127.0.0.1:' + port + '/v1/chat/completions', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, stream: false, messages: [
        { role: 'system', content: system }, { role: 'user', content }
      ] })
    });
  } catch {
    throw Error('本机模型连接失败，请检查服务端口和响应时间。');
  }
  if (!response.ok) throw Error('本机模型请求失败，HTTP ' + response.status);
  const data = await response.json().catch(() => null);
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim() || text.length > 12000) throw Error('模型回复格式无效');
  return text.trim();
}

export async function ask(question, env = process.env) {
  const model = env.VR_LOCAL_MODEL?.trim();
  const port = env.VR_LOCAL_PORT ?? '11434';
  if (!model) throw Error('本地模型未启用，请设置 VR_LOCAL_MODEL。');
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw Error('本地端口无效');
  if (typeof question !== 'string' || !question.trim() || question.length > 1000) throw Error('请输入 1 至 1000 字的问题');
  const source = await chat(port, model,
    '只输出一个英文单词。订单舍入或浏览器测试选 checkout，Commons Lang 缺陷修复或测试召回率选 repair，类集成排序成本选 ordering，其他问题选 unknown。',
    question);
  const name = sources.get(source);
  if (!name) throw Error('未匹配内置实验，未调用任何工具。');
  const client = new Client({ name: 'local-experiment-assistant', version: '0.1.0' });
  let evidence;
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [join(root, 'scripts', 'agent.mjs')]
    }));
    const result = await client.callTool({ name, arguments: {} });
    if (result.isError || result.structuredContent?.source !== 'REFERENCE') throw Error('实验记录读取失败');
    evidence = result.structuredContent;
  } finally {
    await client.close();
  }
  const answer = await chat(port, model,
    '用中文简要回答，只引用所附实验记录中的数据。说明样例范围和证据限制。checkout 是人为注入的订单缺陷。不要声称本次运行了测试。证据不足时明确说明。',
    JSON.stringify({ question, source, evidence }));
  return { model, tool: name, answer, evidence };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(await ask(process.argv.slice(2).join(' ')), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
