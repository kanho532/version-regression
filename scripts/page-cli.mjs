import { checkCandidate } from './check-candidate.mjs';
import { changeHints, supplementChanges } from './change-probes.mjs';
import { combinePlan, supplement } from './input-coverage.mjs';
import { checkTrace } from './plan-trace.mjs';
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { generatedArchive } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { readProposal } from './plan-format.mjs';
import { candidateSchema } from './proposal.mjs';
import { generate, modelInput, recognizePlan } from './contract-planner.mjs';
import { deepseekConfig } from './deepseek-plan.mjs';
import { pageProfile, pageRevision, requirePagePair } from './page-profile.mjs';
import { pageManifest, runPagePair } from './page-runner.mjs';

const text = { type: 'string' };
const flag = { type: 'boolean' };
const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  plan: text, repo: text, base: text, target: text, file: text, rules: text, candidate: text,
  approve: text, deepseek: flag, 'allow-remote': flag, 'no-repair': flag
} });
async function main() {
  const [action] = positionals;
  const { repo, base, target, file, rules, candidate, approve } = values;
  if (!repo || !base || !target || !file || positionals.length !== 1 || !['inspect', 'check', 'draft', 'supplement', 'combine', 'changes', 'run'].includes(action))
    throw Error('需要 inspect、check、draft、supplement、combine、changes 或 run 以及 --repo --base --target --file');
  if (action === 'run' && (!approve || candidate)) throw Error('执行必须用 --approve 指定计划，不能替换候选内容');
  const versions = [base, target].map(rev => pageRevision(repo, rev, file));
  requirePagePair(versions);
  const spec = rules ? readProposal(readFileSync(rules, 'utf8')).draft : undefined;
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  try {
    const profile = await pageProfile(browser, versions, spec);
    if (action === 'inspect') return { profile, modelPayload: modelInput(profile), candidateSchema: candidateSchema(profile) };
    if (action === 'check') return checkCandidate(profile, values.candidate, pageManifest);
    const dir = generatedArchive();
    const plans = new PlanStore(join(dir, 'page-plans'));
    if (action === 'draft') {
      if (!profile.operations.length) throw Error('没有可测表单，请先 inspect 并补充独立规则');
      const allowRemote = values['allow-remote'];
      const draft = candidate
        ? { version: 1, profile, source: 'CANDIDATE', ...recognizePlan(profile, readFileSync(candidate, 'utf8')) }
        : await generate(profile, { allowRemote, repair: !values['no-repair'],
          env: values.deepseek ? deepseekConfig({ approved: allowRemote }) : process.env });
      return plans.save({ ...draft, manifest: pageManifest(draft, profile) });
    }
    if (['supplement', 'combine', 'changes'].includes(action)) {
      const original = plans.read(values.plan);
      if (original.projectId) throw Error('请从工作台修订已登记的页面计划');
      checkTrace(original);
      pageManifest(original, profile);
      const next = action === 'changes'
        ? supplementChanges({ ...original, hints: changeHints(profile, versions.map(v => v.html)) })
        : action === 'combine' ? combinePlan(original) : supplement(original);
      return plans.save({ ...next, manifest: pageManifest(next, profile) });
    }
    if (values.plan && values.plan !== approve) throw Error('审批摘要不一致');
    const snapshot = plans.read(approve);
    if (snapshot.projectId) throw Error('请从工作台审核执行已登记的页面计划');
    const result = await runPagePair(browser, versions, profile, snapshot, join(dir, 'page-evidence'));
    const runs = new PlanStore(join(dir, 'page-runs'));
    const { planId: runId } = runs.save({ approvedPlan: approve, time: new Date().toISOString(), result });
    if (result.results.some(r => !['FIXED', 'STILL_PASSING'].includes(r.change))) process.exitCode = 2;
    return { runId, approvedPlan: approve, ...result };
  } finally {
    await browser.close();
  }
}
try {
  console.log(JSON.stringify(await main(), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
