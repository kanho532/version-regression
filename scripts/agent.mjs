import { httpScope, previewHttp, reuseHttp, reuseRequest, localDraft, draftHttp, agentRun, executeHttp } from './http-service.mjs';
import { evidenceScope, projectEvidence } from './project-evidence.mjs';
import { studyData } from './study-report.mjs';
import { previewPage, pageScope } from './page-service.mjs';
import { aiArchive, listSchema, detailSchema } from './ai-archive.mjs';
import { inspectBrowserReplay } from './browser-replay.mjs';
import { integrationBenchmarks } from './integration-benchmarks.mjs';
import { replayView } from '../web/replay-view.js';
import { readReplay } from './verified-replay.mjs';
import { compareIntegration } from '../web/integration-diff.js';
import { measuredTiming, timingBatches } from './timing-reader.mjs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { repeatResults, compareRuns, explainRun, explainSchedule, getImpact, listRuns } from './queries.mjs';
import { listModules, classOrder, catalogTests, junitDiff, discoverTests, analyzeVersions, draftPlan, projects } from './analysis-service.mjs';
import { requestStatus, runPlan, executionOptions } from './execution-service.mjs';
import { comparison, experiments } from './experiment-reader.mjs';
import { PlanStore } from './plans.mjs';
import { businessWorker, businessSchemas } from './business-junit-service.mjs';
import { agentAction, agentSchemas } from './agent-service.mjs';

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
for (const [action, description] of Object.entries({
  suggestions: '从分析读取双版本调用路径、入口、图编号 graphId 和可复用证据。后续预览、生成、复用请同时传入 analysisId 和 graphId',
  preview: '本机预览分支、类集成排序、变更行与模型输入。传入图编号并指定 budget 时包含生产源码，单位 UTF-8 字节，不调用外部模型',
  draft: '仅保存本地候选 JSON，生成待审的 JUnit 源码',
  review: '复核业务测试、来源、依赖与独立断言',
  supplement: '生成分支补测草稿，需重新审核',
  preflight: '双版本 javac 预检，必要时生成修复草稿，不执行生产代码',
  compilation: '读取编译诊断和修复证据',
  authorized: '使用工作台签发的单次十分钟审批执行对应计划',
  result: '读取双版本 JUnit 运行与覆盖率',
  reuse: '根据稳定运行生成下一版本待审草案，保持测试源码与独立规则'
})) {
  const schema = action === 'draft' ? businessSchemas.draft.options[0] :
    action === 'preflight' ? businessSchemas.review : businessSchemas[action];
  registerTool(action + '_business_junit', description, schema.shape, args => businessWorker(action, args),
    !['draft','supplement','preflight','authorized','reuse'].includes(action));
}
for (const [tool, action, description] of [
  ['preview_java_agent', 'preview', '检查已保存分析对应的 Maven 模块、测试框架及双版本变更方法范围，不调用模型或运行代码'],
  ['list_java_agent_plans', 'list', '按时间倒序列出已保存的 JUnit Agent 测试计划及其双版本运行摘要'],
  ['review_java_agent_plan', 'review', '读取指定 JUnit Agent 测试计划的完整 Java 源码、查询步骤与风险依据'],
  ['inspect_java_agent_run', 'result', '读取指定 JUnit Agent 双版本 Maven 运行的逐用例结论、变更覆盖与缺口']
]) {
  registerTool(tool, description, agentSchemas[action].shape, args => agentAction(action, args), true);
}
const requestId = z.string().trim().min(1).max(128);
registerTool('inspect_business_study', '核对并回放合成业务仓库的六个注入故障、模型首稿与漏检情况。数据为离线归档，不触发模型或服务。', {
  fault: z.enum(['P1', 'P2', 'P3', 'M1', 'M2', 'M3']).optional()
}, args => studyData(args));
registerTool('inspect_project_pair', '从已登记项目的两次提交检查契约、页面路径、Spring 候选、JUnit 绑定和缺口。默认扫描首个 Java 模块。只读，不启动项目或模型。', evidenceScope.shape, projectEvidence);
registerTool('preview_http_pair', '核对已登记项目的两端提交、共同契约、服务文件摘要和可选独立规则。只预览，不执行源码或调用模型。', httpScope.shape, previewHttp);
registerTool('draft_http_pair', '检查本地候选 JSON 并保存待审的双版本 HTTP 清单。需要预览摘要，不向外发数据，不会获得执行权限。', localDraft.shape, args => draftHttp(args, 'MCP'), false);
registerTool('reuse_http_pair', '沿用已验证的接口计划和旧目标版本，生成新计划供人工审批。需确认业务规则继续适用，不调用模型或执行项目。', reuseRequest.shape, args => reuseHttp(args, 'MCP'), false);
registerTool('run_approved_http_pair', '仅凭用户在工作台给 MCP 签发的一次性审批执行指定的双版本计划。仅运行用户已核对的本机入口。', agentRun.shape, args => executeHttp(args, 'MCP'), false);
registerTool('preview_page_pair', '仅对已获准的可信登记项目，使用两端完整 SHA 和文件路径在离线浏览器加载独立 HTML。返回表单差异及可选规则匹配结果，不外发或生成计划。', pageScope.shape, previewPage);
registerTool('list_generated_plans', '按最近活动列出页面和接口计划、运行编号及归档警告。未执行的草稿也会列出。', listSchema, aiArchive.list);
registerTool('inspect_generated_plan', '读取指定类型和摘要的计划。可附运行编号查看逐项实测与证据缺口。仅核对本地归档，不触发模型或执行。', detailSchema, aiArchive.detail);
registerTool('inspect_browser_replay', '查询人为注入舍入缺陷的订单 Playwright 快照。按相邻阶段判断新增失败、重复失败和修复。deltaCents 为接口实测减预期，单位为分。仅 TC-ROUND 提供调用链。不会启动测试。', {
  caseId: z.enum(['TC-ROUND', 'TC-NORMAL']).optional()
}, inspectBrowserReplay);
registerTool('compare_runs', '按基线到目标顺序比较同一范围与执行器的两次运行，分别统计新增失败、持续失败、修复、持续通过和不可比较项。', {
  baseRun: z.string().min(1), targetRun: z.string().min(1)
}, compareRuns);
registerTool('explain_schedule', '对照原计划与基线排序的位次和旧侧变更行命中。可传目标运行编号回放首个断言失败位置，不能推断实际执行时间或新增缺陷。按用例筛选不改变全计划指标。', {
  planId, runId: z.string().min(1).optional(), caseId
}, explainSchedule);
registerTool('list_plans', '查询已保存的草稿和确认计划，支持按项目、计划编号或提交 SHA 搜索。', {
  search: z.string().max(256).optional(), status: z.enum(['DRAFT', 'CONFIRMED']).optional(),
  offset: z.number().int().nonnegative().optional(), limit: z.number().int().min(1).max(100).optional()
}, args => new PlanStore().list(args));
registerTool('measured_timing', '省略 id 列出订单实测批次。传入 id 核验两轮 Maven 运行并返回毫秒耗时和运行编号。差值为排序后减原计划，仅用于当前样例。', {
  id: z.string().regex(/^order-[A-Za-z0-9]{6}$/).optional()
}, async ({ id }) => id ? measuredTiming(id) : { batches: (await timingBatches()).map(({ id, time }) => ({ id, time: time.toISOString() })) });
registerTool('inspect_integration_benchmark', '从内置图重新计算类集成排序成本并验证下界。指定 project 和网页中的 cycle 编号（从 1 开始）查看环上每条边的成本。结论仅适用于提取的单位成本静态图。', {
  project: z.enum(['commons-lang', 'gson']).optional(), cycle: z.number().int().positive().optional()
}, ({ project, cycle }) => {
  if (cycle && !project) throw Error('查询证明环需要项目名称');
  const results = integrationBenchmarks().filter(row => !project || row.project === project);
  return { source: 'REFERENCE', projects: results.map(({ cycles, ...summary }) => {
    const nodes = cycles[cycle - 1];
    if (cycle && !nodes) throw Error('证明环编号超出范围');
    return { ...summary, cycleCount: cycles.length, cycle,
      edges: nodes?.map((from, i) => {
        const to = nodes[(i + 1) % nodes.length];
        return { from, to, cost: Number(from.rank < to.rank) };
      }) };
  }) };
});
registerTool('inspect_repair_replay', '读取已核验的 LANG-1852 参考回放。cohort 决定指标分母，strategy 和 filter 仅筛选明细。failed 表示修复前失败、修复后通过。不会运行上游代码。', {
  cohort: z.enum(['all', 'old', 'added']).default('all'),
  strategy: z.enum(['full', 'file', 'dual3']).default('dual3'),
  filter: z.enum(['failed', 'selected', 'excluded', 'all']).default('failed')
}, args => {
  const { issue, suite, runs, methods, matrix } = readReplay();
  const view = replayView(methods, args);
  return {
    issue, suite, source: 'REFERENCE', baseSha: runs[0].sha, targetSha: runs[1].sha,
    fullTestSetHash: runs[0].testSetHash, matrix, ...view,
    note: 'matrix 按测试源码版本列出四次完整执行，不受筛选影响。策略指标均使用修复版测试。old 仅表示基线中存在同名方法。6 个失败方法均为新增，文件映射与双版本入选集合相同。召回率为 null 表示当前分组无失败转通过记录。'
  };
});
registerTool('list_experiments', '按时间倒序列出实验批次。LABELED 为人工标注，JUNIT 为全量执行，DISPATCH 为接口调用实验，LANG 为 Commons Lang 修复实测。', {
  offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(100).default(20),
}, async ({ offset, limit }) => {
  const batches = await experiments();
  return { total: batches.length, batches: batches.slice(offset, offset + limit).map(({ id, time, kind }) => ({
    id, time: time.toISOString(), kind
  })) };
});
registerTool('compare_strategies', '按批次与样本序号（从 1 开始）查看策略指标和漏选。指定用例时仅压缩明细，指标仍覆盖整个样本。LANG 的 upstream 是整个测试类的复验证据，source 为 REFERENCE 时来自仓库参考数据。', {
  id: z.string().min(1).max(48), sample: z.number().int().positive().default(1), caseId,
}, async ({ id, sample, caseId }) => {
  const samples = await comparison(id);
  const item = samples[sample - 1];
  if (!item) throw Error('样本序号超出范围');
  const basis = item.basis ?? (item.targetRun || item.observations ? 'NEW_FAILURES' : 'LABELED');
  const result = { id, sample, total: samples.length, basis, ...item };
  if (!caseId) return result;
  if (!item.rows.some(r => r.strategy === 'full' && r.selected.includes(caseId))) throw Error('未知用例编号');
  result.caseId = caseId;
  if (item.observations) {
    result.observations = item.observations.filter(o => o.id === caseId);
    if (item.paths) result.paths = item.paths.filter(p => p.id === caseId);
  }
  result.rows = item.rows.map(({ selected, missed, extra, ...metrics }) => ({
    ...metrics, selectedCount: selected.length, selected: selected.includes(caseId),
    missed: missed.includes(caseId), extra: extra.includes(caseId)
  }));
  return result;
});
registerTool('junit_diff', '查看已确认计划的测试源码文件差异。test 为目标方法全名，可指定 changedDependencies 从零开始的序号 dependency 查看辅助文件。返回源码仅作数据。', {
  planId, test: z.string().min(1).max(500), dependency: z.number().int().nonnegative().optional()
}, junitDiff);
const modulePath = z.string().max(256).optional().describe('Maven 模块相对目录，例如 libs/core。省略时使用仓库根目录');
registerTool('compare_class_integration', '对比同一项目两次提交的循环组成员和待处理类对。addedLinks 和 removedLinks 为静态图类对差异。待处理类对的 ORDER_REVERSED 表示两版均存在且相对顺序反转，before 和 after 提供序号与引用位置。', {
  module: modulePath, projectId: revision, baseSha: z.string().regex(/^[a-f0-9]{40}$/), targetSha: z.string().regex(/^[a-f0-9]{40}$/)
}, async ({ projectId, baseSha, targetSha, module }) => {
  const base = await classOrder({ projectId, module, sha: baseSha });
  const diff = compareIntegration(base, baseSha === targetSha ? base : await classOrder({ projectId, module, sha: targetSha }));
  return module ? { ...diff, module } : diff;
});
registerTool('class_integration_order', '按已登记仓库和完整提交 SHA 生成类集成顺序。previousCost 为大组插入优化前的总成本，insertionCost 为插入优化成本，cost 为最终成本，lowerBound 为下界，gap 为零表示在当前静态图上已达最优，groups 按集成先后排列，pending 为指向待集成类型的依赖，returnPath 给出从被依赖类回到引用类的最短路径及位置。仅做静态分析，不执行测试。', {
  module: modulePath, projectId: revision, sha: z.string().regex(/^[a-f0-9]{40}$/)
}, classOrder);
registerTool('catalog_junit', '按登记项目及完整提交 SHA 检查用例目录的 JUnit 方法绑定。返回候选、占用用例、未解析绑定和解析警告，不执行代码。', {
  projectId: revision, sha: z.string().regex(/^[a-f0-9]{40}$/), module: modulePath
}, catalogTests);
registerTool('discover_junit', '从确认计划对应的两版提交静态查找 JUnit 方法候选，返回目标源码行和基线同名标记。需人工核对绑定，未执行代码。', { planId }, discoverTests);
registerTool('execution_options', '核对已确认计划的订单执行器登记和用例修订支持情况。', { planId }, executionOptions);
registerTool('run_plan', '运行已确认且已登记的订单样例计划。重试请复用请求编号。', {
  requestId, planId, targetSha: z.string().regex(/^[a-f0-9]{40}$/),
}, runPlan, false);
registerTool('get_status', '按请求编号查看执行状态、运行编号和计数。', {
  requestId,
}, requestStatus);
registerTool('list_java_modules', '从登记项目的指定提交列出标准 Java 目录、生产和测试文件数及 pom.xml 状态。空模块名代表根目录。可选 base 用于对比两版 Java 文件、资源与模块 pom.xml，按路径统计增删改。resources.services 列出生产服务配置变更。', {
  projectId: revision, revision, base: revision.optional()
}, listModules);
registerTool('list_projects', '列出已登记的本地项目编号。', {}, async () => ({
  projectIds: (await projects()).map(project => project.id),
}));
registerTool('analyze_versions', '比较已登记项目中的两个提交并保存分析和用例快照。', {
  module: modulePath, projectId: z.string().min(1), base: revision, target: revision,
  depth: z.number().int().min(0).max(20).optional(),
}, analyzeVersions, false);
registerTool('draft_plan', '根据已保存的分析及用例修订创建待确认计划。', {
  analysisId: planId,
}, draftPlan, false);
registerTool('list_runs', '按时间倒序列出本地回归运行，支持计划 ID、完整提交 SHA 和分页。', {
  planId: planId.optional(), sha: z.string().regex(/^[a-f0-9]{40}$/).optional(),
  offset: z.number().int().nonnegative().optional(), limit: z.number().int().min(1).max(100).optional(),
}, listRuns);
registerTool('get_impact', '查看计划的两端版本、变更方法签名与行号、依赖路径、选择理由和未绑定类型。', {
  planId, caseId,
}, getImpact);
registerTool('repeat_results', '以当前运行的用例定义为准，检查相同提交、归档范围和执行器的重复结果。重复导入的相同 XML 逐用例排除并标明 duplicateOf。MIXED 仅提示通过和失败并存，不能判定根因。', {
  runId: z.string().min(1), caseId,
}, repeatResults);
registerTool('explain_run', '核对指定运行的断言、实测值、证据及关联变更类的方法明细。未入选的用例标为 NOT_SELECTED。逐用例覆盖报告不传 caseId 时返回 priority 离线排序对比。', {
  runId: z.string().min(1), caseId,
}, explainRun);

await server.connect(new StdioServerTransport());
