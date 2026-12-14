import { checkTrace } from './plan-trace.mjs';
import { combinePlan, supplement } from './input-coverage.mjs';
import { describeIssues, readProposal } from './plan-format.mjs';
import { readFileSync } from 'node:fs';
import { freezeContract, reviewContract, reviseContract } from './contract-review.mjs';
import { deepseekConfig } from './deepseek-plan.mjs';
import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { root } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { inspectContract } from './contract-profile.mjs';
import { generate, modelInput, recognizePlan } from './contract-planner.mjs';
import { executeContract } from './contract-runner.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  exact: { type: 'string' }, candidate: { type: 'string' }, 'no-repair': { type: 'boolean' },
  plan: { type: 'string' }, changes: { type: 'string' },
  spring: { type: 'boolean' }, rules: { type: 'string' }, module: { type: 'string' },
  repo: { type: 'string' }, revision: { type: 'string' }, file: { type: 'string' },
  deepseek: { type: 'boolean' }, 'allow-remote': { type: 'boolean' }, approve: { type: 'string' }, port: { type: 'string' }
} });
async function main() {
  const [action] = positionals;
  if (!values.repo || positionals.length !== 1) throw Error('请提供 inspect、check、draft、review、revise、supplement、combine 或 run 和 --repo 项目目录');
  const profile = inspectContract(values.repo, values.revision, values.file, values);
  if (action === 'inspect') return { profile, modelPayload: modelInput(profile) };
  if (action === 'check') {
    if (!values.candidate) throw Error('检查需要 --candidate 计划文件');
    const raw = readFileSync(values.candidate, 'utf8');
    try {
      const { format, plan } = recognizePlan(profile, raw);
      return { valid: true, format, review: reviewContract({ version: 1, profile, plan }, profile) };
    } catch (error) {
      process.exitCode = 2;
      return { valid: false, issues: describeIssues(error) };
    }
  }
  const plans = new PlanStore(join(root, '.local', 'contract-plans'));
  if (action === 'draft') {
    const allowRemote = values['allow-remote'];
    const env = values.deepseek ? deepseekConfig({ approved: allowRemote }) : process.env;
    return plans.save(freezeContract(await generate(profile, { allowRemote, env, repair: !values['no-repair'] })));
  }
  if (action === 'review') {
    if (!values.plan) throw Error('查看计划需要 --plan 摘要');
    return reviewContract(plans.read(values.plan), profile);
  }
  if (action === 'supplement' || action === 'combine') {
    if (!values.plan) throw Error('补测需要 --plan 摘要');
    const original = plans.read(values.plan);
    checkTrace(original);
    reviewContract(original, profile);
    return plans.save(freezeContract(action === 'combine' ? combinePlan(original) : supplement(original)));
  }
  if (action === 'revise') {
    if (!values.plan || !values.changes) throw Error('修订需要 --plan 摘要和 --changes 文件');
    const { draft: input } = readProposal(readFileSync(values.changes, 'utf8'));
    return plans.save(freezeContract(reviseContract(plans.read(values.plan), profile, input)));
  }
  if (values.changes || (values.plan && values.plan !== values.approve)) throw Error('计划与审批摘要不匹配');
  if (action !== 'run' || !values.approve) throw Error('执行需要 run 和 --approve 计划摘要');
  const snapshot = plans.read(values.approve);
  checkTrace(snapshot);
  const result = await executeContract(snapshot, profile, values.port);
  const runs = new PlanStore(join(root, '.local', 'contract-runs'));
  const { planId: runId } = runs.save({ approvedPlan: values.approve, time: new Date().toISOString(), result });
  if (result.rows.some(row => row.status !== 'PASS')) process.exitCode = 2;
  return { runId, approvedPlan: values.approve, ...result };
}

try {
  console.log(JSON.stringify(await main(), null, 2));
} catch (error) {
  console.error(error.attempts ? JSON.stringify({ error: error.message, attempts: error.attempts }) : error.message);
  process.exitCode = 1;
}
