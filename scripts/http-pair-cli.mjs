import { checkCandidate } from './check-candidate.mjs';
import { changeHints, supplementChanges } from './change-probes.mjs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { generatedArchive } from './runtime.mjs';
import { httpPair, runPair } from './http-pair.mjs';
import { PlanStore } from './plans.mjs';
import { candidateSchema } from './proposal.mjs';
import { generate, modelInput, recognizePlan } from './contract-planner.mjs';
import { deepseekConfig } from './deepseek-plan.mjs';
import { freezeContract, reviewContract } from './contract-review.mjs';
import { combinePlan, supplement } from './input-coverage.mjs';
import { checkTrace } from './plan-trace.mjs';

const text = { type: 'string' }, flag = { type: 'boolean' };
const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  repo: text, base: text, target: text, file: text, entry: text, candidate: text, exact: text,
  deepseek: flag, 'allow-remote': flag, 'no-repair': flag, 'trust-code': flag, plan: text, approve: text
} });

async function main() {
  const [action] = positionals;
  if (positionals.length !== 1 || !['inspect', 'check', 'draft', 'review', 'supplement', 'combine', 'changes', 'run'].includes(action))
    throw Error('选择 inspect、check、draft、review、supplement、combine、changes 或 run');
  const pair = httpPair(values);
  const { profile } = pair;
  if (action === 'inspect') return { profile, modelPayload: modelInput(profile), candidateSchema: candidateSchema(profile) };
  if (action === 'check') return checkCandidate(profile, values.candidate, reviewContract);
  const dir = generatedArchive();
  const plans = new PlanStore(join(dir, 'contract-plans'));
  if (action === 'draft') {
    const allowRemote = values['allow-remote'];
    const draft = values.candidate
      ? { version: 1, profile, source: 'CANDIDATE', ...recognizePlan(profile, readFileSync(values.candidate, 'utf8')) }
      : await generate(profile, { allowRemote, repair: !values['no-repair'],
        env: values.deepseek ? deepseekConfig({ approved: allowRemote }) : process.env });
    return plans.save(freezeContract(draft));
  }
  if (!values.plan) throw Error('请使用 --plan 指定计划摘要');
  const snapshot = plans.read(values.plan);
  checkTrace(snapshot);
  const review = reviewContract(snapshot, profile);
  if (action === 'review') return review;
  if (snapshot.scope) throw Error('该计划由工作台或 MCP 管理，请从工作台审核执行');
  if (action === 'changes') return plans.save(freezeContract(supplementChanges({
    ...snapshot, hints: changeHints(profile, pair.files)
  })));
  if (action === 'combine') return plans.save(freezeContract(combinePlan(snapshot)));
  if (action === 'supplement') return plans.save(freezeContract(supplement(snapshot)));
  if (values.candidate || values.approve !== values.plan || !values['trust-code'])
    throw Error('请核对源码并传入 --trust-code 和匹配的 --approve 摘要');
  const result = await runPair(snapshot, pair, { approve: values.approve, trustCode: true });
  const runs = new PlanStore(join(dir, 'contract-runs'));
  const { planId: runId } = runs.save({ approvedPlan: values.plan, trustedCode: true, time: new Date().toISOString(), result });
  if (result.rows.some(r => !['STILL_PASSING', 'FIXED'].includes(r.change))) process.exitCode = 2;
  return { runId, approvedPlan: values.plan, ...result };
}

try {
  console.log(JSON.stringify(await main(), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
