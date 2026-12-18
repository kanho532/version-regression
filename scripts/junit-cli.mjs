import { join, basename, resolve } from 'node:path';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import { readFileSync, writeFileSync } from 'node:fs';
import { generatedArchive } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { deepseekConfig } from './deepseek-plan.mjs';
import { checkTrace } from './plan-trace.mjs';
import { analyzeDecisions } from './java-decisions.mjs';
import { junitScope, junitPayload, recognizeJUnit, generateJUnit, freezeJUnit, verifyJUnit } from './junit-design.mjs';
import { runJUnit } from './junit-execute.mjs';

const text = { type: 'string' }, flag = { type: 'boolean' };
const { values: v, positionals } = parseArgs({ allowPositionals: true, options: {
  repo: text, base: text, target: text, spec: text, candidate: text, plan: text, run: text, approve: text, out: text,
  deepseek: flag, 'allow-remote': flag, 'no-repair': flag, 'trust-code': flag
} });

async function main() {
  const [action] = positionals;
  if (positionals.length !== 1 || !['inspect', 'draft', 'review', 'supplement', 'run', 'reuse', 'export'].includes(action))
    throw Error('选择 inspect、draft、review、supplement、run、reuse 或 export');
  if (!v.repo || !v.base || !v.target || !v.spec) throw Error('需要 --repo --base --target --spec');
  const repo = resolve(v.repo);
  const scope = junitScope(repo, v.base, v.target, JSON.parse(readFileSync(v.spec, 'utf8').replace(/^\uFEFF/, '')));
  const { profile, inventories } = scope;
  if (action === 'inspect') return { profile, modelPayload: junitPayload(profile),
    branches: analyzeDecisions(inventories, profile.spec.fields) };
  const plans = new PlanStore(join(generatedArchive(), 'junit-plans'));
  const runs = new PlanStore(join(generatedArchive(), 'junit-runs'));
  if (action === 'draft') {
    const allowRemote = !!v['allow-remote'];
    const draft = v.candidate
      ? { version: 1, profile, ...recognizeJUnit(profile, readFileSync(v.candidate, 'utf8')) }
      : await generateJUnit(profile, { allowRemote, repair: !v['no-repair'],
        env: v.deepseek ? deepseekConfig({ approved: allowRemote }) : process.env });
    return plans.save(freezeJUnit(draft, inventories));
  }
  if (!v.plan) throw Error('需要 --plan 计划摘要');
  const snapshot = plans.read(v.plan);
  function verifyHistory(child) {
    while (child.reuse) {
      const parent = plans.read(child.reuse.planId);
      const record = runs.read(child.reuse.runId);
      if (parent.profile.versions[1].sha !== child.profile.versions[0].sha ||
          !isDeepStrictEqual(parent.profile.spec, child.profile.spec) ||
          !isDeepStrictEqual(parent.plan, child.plan) || child.model !== parent.model ||
          !isDeepStrictEqual(parent.cases, child.cases) || child.codeHash !== parent.codeHash ||
          record.approvedPlan !== parent.planId || record.result.codeHash !== child.codeHash ||
          !record.result.target.stable || !record.result.base.stable ||
          record.result.outcomes.some(o => o.status === 'INCONCLUSIVE')) throw Error('复用来源不匹配或历史执行不稳定');
      child = parent;
    }
    if (child.model && !child.traceId) throw Error('缺少模型记录');
    checkTrace(child);
  }
  if (action === 'reuse') {
    const { version, plan, model } = snapshot;
    const next = freezeJUnit({ version, profile, plan, model, reuse: { planId: v.plan, runId: v.run } },
      inventories, false, snapshot.cases.slice(plan.methods.length));
    verifyHistory(next);
    return plans.save(next);
  }
  verifyHistory(snapshot);
  verifyJUnit(snapshot, scope);
  if (action === 'review') return snapshot;
  if (action === 'supplement') {
    if (snapshot.parentPlanId || snapshot.reuse) throw Error('仅原始草案可以补测');
    const { planId, branches, cases, code, codeHash, ...draft } = snapshot;
    if (!branches.additions.length) throw Error('当前搜索范围没有新增分支输入');
    return plans.save(freezeJUnit({ ...draft, parentPlanId: planId }, inventories, true));
  }
  if (v.approve !== v.plan) throw Error('请审核后传入与 --plan 一致的 --approve 摘要');
  if (action === 'export') {
    if (!v.out || basename(v.out) !== 'GeneratedRegressionTest.java') throw Error('--out 必须指向 GeneratedRegressionTest.java');
    writeFileSync(v.out, snapshot.code, { flag: 'wx' });
    return { planId: v.plan, out: v.out, codeHash: snapshot.codeHash };
  }
  const result = runJUnit(repo, snapshot, { approve: v.approve, trustCode: v['trust-code'] });
  if (snapshot.reuse) {
    const prior = runs.read(snapshot.reuse.runId).result.target;
    if (!isDeepStrictEqual(prior.rounds[0].rows, result.base.rounds[0].rows)) throw Error('复用基线与历史执行不一致');
  }
  const { planId: runId } = runs.save({ approvedPlan: v.plan, time: new Date().toISOString(), result });
  if (result.outcomes.some(o => !['PASS', 'RECOVERED'].includes(o.status))) process.exitCode = 2;
  return { runId, approvedPlan: v.plan, ...result };
}

main().then(value => console.log(JSON.stringify(value, null, 2))).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
