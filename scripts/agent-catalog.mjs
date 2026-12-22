import { join } from 'node:path';
import { readdirSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { PlanStore } from './plans.mjs';
import { appendCases, projectKey, readCatalog } from './catalog.mjs';
import { root, generatedArchive } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';

export const agentStore = kind => new PlanStore(join(generatedArchive(), 'java-agent-' + kind));
const agentId = /^JA-[a-f0-9]{64}$/;

// One catalog row represents an intact reviewed Java file. Attribute only
// classes with measured hits, never every class the model happened to read.
function evidence(plan, runId) {
  const { approvedPlan, result } = agentStore('runs').read(runId);
  const { analysis } = new PlanStore(join(root, '.local/analyses')).read(plan.analysisId);
  if (approvedPlan !== plan.planId || result.codeHash !== plan.codeHash || fingerprint(plan.code) !== plan.codeHash)
    throw Error('执行记录与审核源码不一致');
  const { base, target, outcomes } = result;
  const prefix = (plan.packageName ? plan.packageName + '.' : '') + 'AgentRegressionTest#';
  const tests = plan.names.map(name => prefix + name).sort();
  for (const [side, sha] of [[base, analysis.baseSha], [target, analysis.targetSha]]) {
    if (!side.stable || side.sha !== sha || !side.reportHash || !side.repeat?.reportHash ||
        !isDeepStrictEqual(side.rows, side.repeat.rows) || !isDeepStrictEqual(side.rows.map(r => r.test).sort(), tests))
      throw Error('需要双版本稳定复测及完整的测试报告');
  }
  const statuses = tests.map(test => {
    const [before, after] = [base, target].map(s => s.rows.find(r => r.test === test).status);
    if (![before, after].every(x => ['PASS', 'FAIL'].includes(x)) || (before === 'FAIL' && after === 'FAIL'))
      throw Error('异常、跳过或双侧失败的测试不能入库');
    const status = before === after ? 'PASS' : before === 'PASS' ? 'REGRESSION' : 'RECOVERED';
    const row = outcomes.find(o => o.test === test);
    if (row?.status !== status || row.before !== before || row.after !== after) throw Error('测试判定与报告不一致');
    return status;
  });
  const measured = target.changes?.rows.length ? target : base;
  if (!target.changes || !base.changes || !measured.changes.hit) throw Error('缺少变更行命中证据，不能入库');
  const types = [...new Set([base, target].flatMap(side =>
    side.changes.rows.filter(r => r.hit > 0).map(r => r.type)))].sort();
  return { analysis, types, confirmedRegression: statuses.includes('REGRESSION') };
}

function bindings(row, project, module) {
  const store = agentStore('bindings');
  const first = store.read(row.id.slice(3));
  if (row.revision !== 1 || first.project !== projectKey(project) || first.module !== module)
    throw Error('项目、模块或目录修订不匹配');
  const next = agentStore('bindings/' + first.planId);
  return [first, ...readdirSync(next.directory).filter(f => /^[a-f0-9]{64}\.json$/.test(f))
    .map(f => next.read(f.slice(0, -5))).filter(b => b.project === first.project &&
      b.module === module && b.codeHash === first.codeHash && b.root === first.planId)];
}

export function agentRecommendations(project, analysis, catalog) {
  return analysis.recommendations.filter(rec => agentId.test(rec.caseId)).map(rec => {
    const item = { caseId: rec.caseId, title: rec.title, agent: true };
    try {
      const row = catalog.cases.find(c => c.id === rec.caseId);
      const link = bindings(row, project, analysis.module || '').find(b => b.target === analysis.baseSha);
      if (!link) throw Error('没有对应本次基线的已入库执行记录');
      const plan = agentStore('plans').read(link.originPlan);
      const proof = evidence(plan, link.runId);
      if (plan.codeHash !== link.codeHash || proof.analysis.targetSha !== analysis.baseSha ||
          proof.analysis.projectId !== project.id || (proof.analysis.module || '') !== link.module)
        throw Error('基线执行证据不匹配');
      return { ...item, available: true, planId: plan.planId, runId: link.runId,
        count: plan.names.length, confirmedRegression: proof.confirmedRegression };
    } catch (e) { return { ...item, available: false, warning: e.message }; }
  });
}

export async function publishAgent(project, plan, input) {
  if (input.approvedCode !== plan.codeHash) throw Error('请审核当前代码后入库');
  const { analysis, types, confirmedRegression } = evidence(plan, input.runId);
  if (confirmedRegression && !input.confirmRegression) throw Error('请明确确认保留目标版本的回归用例');
  const current = await readCatalog(project);
  const module = analysis.module || '';
  const entry = { project: projectKey(project), module, target: analysis.targetSha,
    originPlan: plan.planId, runId: input.runId, codeHash: plan.codeHash, confirmedRegression };
  for (const row of current.catalog.cases.filter(c => agentId.test(c.id))) {
    const prior = agentStore('bindings').read(row.id.slice(3));
    if (prior.module !== module || prior.codeHash !== plan.codeHash) continue;
    const links = bindings(row, project, module);
    const saved = { caseId: row.id, version: current.version };
    if (links.some(b => b.originPlan === plan.planId && b.runId === input.runId))
      return { ...saved, duplicate: true };
    if (current.token !== input.catalogToken) throw Error('目录版本已变化，请刷新后再试');
    if (plan.reuse?.caseId !== row.id || !links.some(b => b.originPlan === plan.reuse.planId &&
        b.runId === plan.reuse.runId && b.target === analysis.baseSha))
      throw Error('同一份测试已入库，请从匹配的基线复用');
    agentStore('bindings/' + prior.planId).save({ ...entry, root: prior.planId, previous: plan.reuse });
    return { ...saved, continued: true };
  }
  if (plan.reuse) throw Error('原入库记录已变化，请重新分析');
  const { planId } = agentStore('bindings').save(entry);
  const row = { id: 'JA-' + planId, title: ('Agent · ' + plan.names.length + ' 条 · ' + plan.issue).slice(0, 300),
    revision: 1, types };
  const saved = await appendCases(project, input.catalogToken, [row]);
  return { caseId: row.id, version: saved.version };
}

export async function reuseAgent(project, analysis, view, caseId) {
  const { catalog } = await readCatalog(project);
  const snapshot = new PlanStore(join(root, '.local/analyses')).read(view.analysisId);
  if (!isDeepStrictEqual(catalog, snapshot.catalog)) throw Error('目录已变化，请重新分析');
  const link = agentRecommendations(project, analysis, catalog).find(r => r.caseId === caseId);
  if (!link?.available || view.base === view.target) throw Error(link?.warning || '请核对基线、目标版本与入库记录');
  const { code, codeHash, packageName, names, reason, issue } = agentStore('plans').read(link.planId);
  return agentStore('plans').save({ code, codeHash, packageName, names, reason, issue, steps: [], readBytes: 0,
    round: 0, task: 'REUSE', analysisId: view.analysisId, scopeId: view.scopeId,
    reuse: { caseId, planId: link.planId, runId: link.runId } });
}
