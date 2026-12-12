import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { explainRun, getImpact, listRuns } from './queries.mjs';
import { analyzeVersions, draftPlan, projects } from './analysis-service.mjs';
import { requestStatus, runPlan } from './execution-service.mjs';

const server = new McpServer({ name: 'version-regression', version: '0.1.0' });
const planId = z.string().regex(/^[a-f0-9]{64}$/);
const caseId = z.string().min(1).optional();

function registerTool(name, description, inputSchema, query, readOnlyHint = true) {
  server.registerTool(name, {
    description, inputSchema,
    annotations: { readOnlyHint, destructiveHint: false, openWorldHint: false },
  }, async args => {
    const result = await query(args);
    return { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] };
  });
}

const revision = z.string().trim().min(1).max(256);
const requestId = z.string().trim().min(1).max(128);
registerTool('run_plan', '运行已确认且已登记的订单样例计划。重试请复用请求编号。', {
  requestId, planId, targetSha: z.string().regex(/^[a-f0-9]{40}$/),
}, runPlan, false);
registerTool('get_status', '按请求编号查看执行状态、运行编号和计数。', {
  requestId,
}, requestStatus);
registerTool('list_projects', '列出已登记的本地项目编号。', {}, async () => ({
  projectIds: (await projects()).map(project => project.id),
}));
registerTool('analyze_versions', '比较已登记项目中的两个提交并保存分析和用例快照。', {
  projectId: z.string().min(1), base: revision, target: revision,
  depth: z.number().int().min(0).max(20).optional(),
}, analyzeVersions, false);
registerTool('draft_plan', '根据已保存的分析及用例修订创建待确认计划。', {
  analysisId: planId,
}, draftPlan, false);
registerTool('list_runs', '按时间倒序列出本地回归运行，支持计划 ID、完整提交 SHA 和分页。', {
  planId: planId.optional(), sha: z.string().regex(/^[a-f0-9]{40}$/).optional(),
  offset: z.number().int().nonnegative().optional(), limit: z.number().int().min(1).max(100).optional(),
}, listRuns);
registerTool('get_impact', '查看计划的两端版本、依赖路径、选择理由和未绑定类型。', {
  planId, caseId,
}, getImpact);
registerTool('explain_run', '核对指定运行的断言、实测值和证据。未入选的用例标为 NOT_SELECTED。', {
  runId: z.string().min(1), caseId,
}, explainRun);

await server.connect(new StdioServerTransport());
