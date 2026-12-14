import { candidateSchema } from './proposal.mjs';
import { checkTrace } from './plan-trace.mjs';
import { combinePlan, combinations, inputCoverage, supplement } from './input-coverage.mjs';
import { isDeepStrictEqual } from 'node:util';
import { aiArchive } from './ai-archive.mjs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { z } from 'zod';
import { projects } from './analysis-service.mjs';
import { root } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { modelInput, generate, recognizePlan } from './contract-planner.mjs';
import { deepseekConfig } from './deepseek-plan.mjs';
import { fingerprint } from './plan-format.mjs';
import { pageProfile, pageRevision } from './page-profile.mjs';
import { pageManifest, runPagePair } from './page-runner.mjs';

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const pageScope = z.object({
  projectId: z.string().regex(/^[A-Za-z0-9_-]+$/), base: sha, target: sha,
  file: z.string().trim().min(1).max(256), rules: z.array(z.unknown()).max(24).optional()
}).strict();
const preview = pageScope.extend({ previewId: digest });
const draftSchema = z.discriminatedUnion('mode', [
  preview.extend({ mode: z.literal('candidate'), candidate: z.string().trim().min(1).max(64000) }),
  preview.extend({ mode: z.literal('deepseek'), allowRemote: z.literal(true) })
]);

function folder(kind) {
  return join(process.env.VR_GENERATED_ARCHIVE || join(root, '.local'), 'page-' + kind);
}

async function withProfile(scope, use) {
  const { projectId, base, target, file, rules } = scope;
  if (base === target) throw Error('请选择两个不同的提交');
  const project = (await projects()).find(p => p.id === projectId);
  if (!project) throw Error('项目未登记');
  const versions = [base, target].map(rev => pageRevision(resolve(root, project.repo), rev, file));
  if (versions[0].sha !== base || versions[1].sha !== target) throw Error('提交解析结果不一致');
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  try {
    const profile = await pageProfile(browser, versions, rules?.length ? { rules } : undefined);
    return await use({ browser, profile, versions });
  } finally {
    await browser.close();
  }
}

export async function previewPage(input) {
  const scope = pageScope.parse(input);
  const profile = await withProfile(scope, ({ profile }) => profile);
  const modelPayload = modelInput(profile);
  const previewId = fingerprint(JSON.stringify({ projectId: scope.projectId, profile, modelPayload }));
  return { previewId, profile, modelPayload, candidateSchema: candidateSchema(profile) };
}

export async function draftPage(input) {
  const request = draftSchema.parse(input);
  const { mode, projectId, base, target, file, rules } = request;
  const { previewId, profile } = await previewPage({ projectId, base, target, file, rules });
  if (previewId !== request.previewId) throw Error('范围、控件或规则有变化，请重新预览');
  if (rules?.length !== profile.operations.length) throw Error('规则未匹配可执行表单，请重新预览');
  if (!profile.operations.length) throw Error('没有符合独立规则的表单');
  const draft = mode === 'candidate'
    ? { version: 1, profile, source: 'CANDIDATE', ...recognizePlan(profile, request.candidate) }
    : await generate(profile, { env: deepseekConfig({ approved: request.allowRemote }), allowRemote: true });
  const saved = new PlanStore(folder('plans')).save({
    ...draft, projectId, previewId, manifest: pageManifest(draft, profile)
  });
  return proposal(saved);
}

function proposal(saved) {
  return { combinations: combinations(saved.profile, saved.plan.cases), traceId: saved.traceId, attempts: saved.attempts, sampling: inputCoverage(saved.profile, saved.plan.cases), planId: saved.planId, model: saved.model ?? saved.source,
    usage: saved.usage, objective: saved.plan.objective, manifest: saved.manifest };
}

export function supplementPage(input) {
  const { planId, previewId, pair } = z.object({
    planId: digest, previewId: digest, pair: z.boolean().optional()
  }).strict().parse(input);
  const plans = new PlanStore(folder('plans'));
  const original = plans.read(planId);
  checkTrace(original);
  if (!original.projectId || original.previewId !== previewId) throw Error('计划与页面预览不一致');
  if (!isDeepStrictEqual(original.manifest, pageManifest(original, original.profile))) throw Error('原计划清单不一致');
  const draft = { ...(pair ? combinePlan(original) : supplement(original)), projectId: original.projectId, previewId };
  return proposal(plans.save({ ...draft, manifest: pageManifest(draft, draft.profile) }));
}

function verifySource(planId, runId) {
  const record = aiArchive.detail({ kind: 'page', planId, runId });
  if (!record.projectId || record.run.warnings.length ||
      record.run.rows.some(row => ['UNSTABLE', 'INCONCLUSIVE', 'BASE_DRIFT'].includes(row.change))) {
    throw Error('来源未登记、证据不全或存在未稳定复现的用例，不能直接复用');
  }
  return record.run.rows.map(row => ({ id: row.id, actual: row.target.actual }));
}

export const reuseSchema = z.object({
  planId: digest, runId: digest, target: sha, confirmRules: z.literal(true)
}).strict();

export async function reusePage(input) {
  const { planId, runId, target } = reuseSchema.parse(input);
  const previous = verifySource(planId, runId);
  const plans = new PlanStore(folder('plans'));
  const original = plans.read(planId);
  const { projectId, profile: prior, plan } = original;
  const { file, sha: base } = prior.versions[1];
  const rules = prior.operations.map(op => op.rule);
  const { profile, previewId } = await previewPage({ projectId, base, target, file, rules });
  if (!isDeepStrictEqual(profile.versions[0], prior.versions[1]) ||
      !isDeepStrictEqual(profile.operations, prior.operations)) {
    throw Error('控件、输入范围或规则与来源不一致，请重新设计测试');
  }
  const draft = { version: 1, source: 'REUSED', projectId, profile, plan, previewId,
    reuse: { planId, runId, previous, rulesConfirmed: true } };
  const manifest = pageManifest(draft, profile);
  if (!isDeepStrictEqual(manifest, original.manifest)) throw Error('复用清单与来源不一致');
  const saved = plans.save({ ...draft, manifest });
  return { planId: saved.planId, previewId, objective: plan.objective, manifest,
    versions: profile.versions, skipped: profile.skipped };
}

export async function executePage(input) {
  const { planId, approvedPlan, previewId } = z.object({
    planId: digest, approvedPlan: digest, previewId: digest
  }).strict().parse(input);
  if (approvedPlan !== planId) throw Error('审批摘要和所选计划不一致');
  const snapshot = new PlanStore(folder('plans')).read(planId);
  if (!snapshot.projectId || snapshot.previewId !== previewId) throw Error('审批与页面预览不一致');
  if (snapshot.reuse) {
    const { planId: parent, runId, previous } = snapshot.reuse;
    if (!isDeepStrictEqual(previous, verifySource(parent, runId))) throw Error('历史观察值不一致');
  }
  const [base, target] = snapshot.profile.versions;
  const rules = snapshot.profile.operations.map(op => op.rule);
  const scope = { projectId: snapshot.projectId, base: base.sha, target: target.sha, file: base.file, rules };
  const result = await withProfile(scope, ({ browser, versions, profile }) =>
    runPagePair(browser, versions, profile, snapshot, folder('evidence')));
  const { planId: runId } = new PlanStore(folder('runs')).save({
    time: new Date().toISOString(), approvedPlan, result
  });
  return { planId, runId };
}
