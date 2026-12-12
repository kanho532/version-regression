import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { root } from './runtime.mjs';

const client = new Client({ name: 'regression-contract-test', version: '1.0.0' });
const transport = new StdioClientTransport({ command: process.execPath, args: [join(root, 'scripts', 'agent.mjs')] });
await client.connect(transport);
try {
  const { tools } = await client.listTools();
  for (const name of ['list_runs', 'get_impact', 'explain_run']) {
    assert.ok(tools.some(tool => tool.name === name && tool.annotations.readOnlyHint));
  }
  const result = await client.callTool({ name: 'list_runs', arguments: { limit: 1 } });
  assert.ok(result.structuredContent.runs.length <= 1);
  const invalid = await client.callTool({ name: 'get_impact', arguments: { planId: '../x' } });
  assert.equal(invalid.isError, true);
  if (process.argv[2]) {
    const runId = process.argv[2];
    const detail = await client.callTool({ name: 'explain_run', arguments: { runId, caseId: 'TC-ROUND' } });
    const { planId, cases } = detail.structuredContent;
    assert.equal(cases[0].status, 'FAIL');
    assert.deepEqual(cases[0].assertions.map(a => [a.expected, a.actual]), [['0.09', '0.10'], [9, 10]]);
    assert.equal(cases[0].evidence.filter(item => item.available).length, 2);
    const impact = await client.callTool({ name: 'get_impact', arguments: { planId, caseId: 'TC-ROUND' } });
    assert.ok(impact.structuredContent.items[0].reasons.some(reason => reason.distance === 2));
    const stock = await client.callTool({ name: 'explain_run', arguments: { runId, caseId: 'TC-STOCK' } });
    assert.equal(stock.structuredContent.cases[0].status, 'NOT_SELECTED');
    console.log('Verified archived checkout evidence and selection reasons.');
  }
  console.log('MCP stdio contract passed.');
} finally {
  await client.close();
}
