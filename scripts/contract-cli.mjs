import { readFileSync } from 'node:fs';
import { freezeContract, reviewContract, reviseContract } from './contract-review.mjs';
import { deepseekConfig } from './deepseek-plan.mjs';
import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { root } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { inspectContract } from './contract-profile.mjs';
import { generate, modelInput } from './contract-planner.mjs';
import { executeContract } from './contract-runner.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  plan: { type: 'string' }, changes: { type: 'string' },
  repo: { type: 'string' }, revision: { type: 'string' }, file: { type: 'string' },
  deepseek: { type: 'boolean' }, 'allow-remote': { type: 'boolean' }, approve: { type: 'string' }, port: { type: 'string' }
} });
async function main() {
  const [action] = positionals;
  if (!values.repo || positionals.length !== 1) throw Error('请提供 inspect、draft、review、revise 或 run 和 --repo 项目目录');
  const profile = inspectContract(values.repo, values.revision, values.file);
  if (action === 'inspect') return { profile, modelPayload: modelInput(profile) };
  const plans = new PlanStore(join(root, '.local', 'contract-plans'));
  if (action === 'draft') {
    const allowRemote = values['allow-remote'];
    const env = values.deepseek ? deepseekConfig({ approved: allowRemote }) : process.env;
    return plans.save(freezeContract(await generate(profile, { allowRemote, env })));
  }
  if (action === 'review') {
    if (!values.plan) throw Error('查看计划需要 --plan 摘要');
    return reviewContract(plans.read(values.plan), profile);
  }
  if (action === 'revise') {
    if (!values.plan || !values.changes) throw Error('修订需要 --plan 摘要和 --changes 文件');
    const input = JSON.parse(readFileSync(values.changes, 'utf8').replace(/^\uFEFF/, ''));
    return plans.save(freezeContract(reviseContract(plans.read(values.plan), profile, input)));
  }
  if (values.changes || (values.plan && values.plan !== values.approve)) throw Error('计划与审批摘要不匹配');
  if (action !== 'run' || !values.approve) throw Error('执行需要 run 和 --approve 计划摘要');
  const snapshot = plans.read(values.approve);
  const result = await executeContract(snapshot, profile, values.port);
  const runs = new PlanStore(join(root, '.local', 'contract-runs'));
  const { planId: runId } = runs.save({ approvedPlan: values.approve, time: new Date().toISOString(), result });
  if (result.rows.some(row => row.status !== 'PASS')) process.exitCode = 2;
  return { runId, approvedPlan: values.approve, ...result };
}

try {
  console.log(JSON.stringify(await main(), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
