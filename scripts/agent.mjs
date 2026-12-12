import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { explainRun, getImpact, listRuns } from './queries.mjs';

const server = new McpServer({ name: 'version-regression', version: '0.1.0' });
const planId = z.string().regex(/^[a-f0-9]{64}$/);
const caseId = z.string().min(1).optional();

function registerQuery(name, description, inputSchema, query) {
  server.registerTool(name, {
    description, inputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async args => {
    const result = query(args);
    return { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] };
  });
}

registerQuery('list_runs', '按时间倒序列出本地回归运行，支持计划 ID、完整提交 SHA 和分页。', {
  planId: planId.optional(), sha: z.string().regex(/^[a-f0-9]{40}$/).optional(),
  offset: z.number().int().nonnegative().optional(), limit: z.number().int().min(1).max(100).optional(),
}, listRuns);
registerQuery('get_impact', '查看冻结计划的两端版本、依赖路径、选择理由和未绑定类型。', {
  planId, caseId,
}, getImpact);
registerQuery('explain_run', '核对指定运行的断言、实测值和证据。未入选的用例标为 NOT_SELECTED。', {
  runId: z.string().min(1), caseId,
}, explainRun);

await server.connect(new StdioServerTransport());
