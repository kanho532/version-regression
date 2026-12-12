import assert from 'node:assert/strict';
import { copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createFixture } from './create-fixture.mjs';
import { git, root, run, writeJson } from './runtime.mjs';

const repo = createFixture();
const catalog = join(repo, 'catalog.json');
const registry = join(repo, 'projects.json');
copyFileSync(join(root, 'fixtures', 'catalog.json'), catalog);
writeJson(registry, [{ id: 'order', repo, catalog }]);
const client = new Client({ name: 'analysis-contract', version: '1.0.0' });
const transport = new StdioClientTransport({
  command: process.execPath, args: [join(root, 'scripts', 'agent.mjs')],
  env: { ...process.env, REGRESSION_PROJECTS: registry },
});
await client.connect(transport);
async function call(name, args) {
  const response = await client.callTool({ name, arguments: args });
  assert.ok(!response.isError, response.content[0].text);
  return response.structuredContent;
}
try {
  assert.deepEqual((await call('list_projects', {})).projectIds, ['order']);
  const request = { projectId: 'order', base: 'baseline', target: 'defect' };
  const rejected = await client.callTool({ name: 'analyze_versions', arguments: { ...request, projectId: 'other' } });
  assert.equal(rejected.isError, true);
  const analysis = await call('analyze_versions', request);
  assert.equal(analysis.targetSha, git(repo, 'rev-parse', 'defect').trim());
  writeFileSync(catalog, '{"cases":[]}');
  const draft = await call('draft_plan', { analysisId: analysis.analysisId });
  assert.equal(draft.status, 'DRAFT');
  assert.deepEqual(draft.items.filter(item => item.selected).map(item => item.caseId).sort(),
    ['TC-NORMAL', 'TC-ROUND']);
  const confirmed = JSON.parse(run(process.execPath, ['scripts/plan-cli.mjs', 'confirm', draft.planId]));
  const impact = await call('get_impact', { planId: confirmed.planId });
  assert.equal(impact.status, 'CONFIRMED');
  assert.equal(impact.targetSha, analysis.targetSha);
  assert.deepEqual(impact.items, draft.items);
  console.log('MCP project selection, immutable catalog, CLI confirmation and retrieval passed.');
} finally {
  await client.close();
}
