import { randomUUID } from 'node:crypto';
import { changeGaps, changeHints, supplementChanges } from './change-probes.mjs';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { aiArchive } from './ai-archive.mjs';
import { projects } from './analysis-service.mjs';
import { generatedArchive, root } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { httpPair, runPair } from './http-pair.mjs';
import { applyExactRules } from './exact-rule.mjs';
import { candidateSchema } from './proposal.mjs';
import { checkTrace } from './plan-trace.mjs';
import { generate, modelInput, recognizePlan } from './contract-planner.mjs';
import { fingerprint } from './plan-format.mjs';
import { deepseekConfig } from './deepseek-plan.mjs';
import { freezeContract, reviewContract } from './contract-review.mjs';
import { combinePlan, combinations, supplement } from './input-coverage.mjs';

const sha = z.string().regex(/^[0-9a-f]{40}$/);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const candidate = z.string().trim().min(1).max(64000);
export const httpScope = z.object({
  projectId: z.string().regex(/^[a-zA-Z0-9_-]+$/), base: sha, target: sha,
  file: z.string().min(1).max(256).regex(/^(?!\/)(?!.*(?:^|\/)\.\.\/)[^\\\x00-\x1f]+\.json$/),
  entry: z.string().max(256).regex(/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.mjs$/),
  exactJson: z.string().max(16000).optional()
}).strict();
export const localDraft = httpScope.extend({ previewId: digest, candidate });
const webDraft = httpScope.extend({ previewId: digest, allowRemote: z.literal(true) });
const selected = z.object({ planId: digest, previewId: digest }).strict();
const approval = selected.extend({ approvedPlan: digest, trustCode: z.literal(true) });
export const agentRun = z.object({ planId: digest, approvalId: digest }).strict();

function store(name) {
  return new PlanStore(join(generatedArchive(), 'contract-' + name));
}

async function loadPair(scope) {
  const project = (await projects()).find(p => p.id === scope.projectId);
  if (!project) throw Error('项目未登记');
  const { base, target, entry, file, exactJson } = scope;
  const pair = httpPair({ repo: resolve(root, project.repo), base, target, entry, file });
  if (exactJson !== undefined) pair.profile = applyExactRules(pair.profile, exactJson);
  const { profile } = pair;
  if (profile.versions[0].sha !== base || profile.versions[1].sha !== target) throw Error('提交与登记范围不一致');
  if (profile.operations.length > 24) throw Error('请将范围缩小到 24 个 GET 操作以内');
  const modelPayload = modelInput(profile);
  const previewId = fingerprint(JSON.stringify({ scope, profile, modelPayload }));
  return { pair, preview: { previewId, profile, modelPayload, candidateSchema: candidateSchema(profile) } };
}

export async function previewHttp(input) {
  return (await loadPair(httpScope.parse(input))).preview;
}

function describe(snapshot) {
  const review = reviewContract(snapshot, snapshot.profile);
  return { ...review, changeGaps: changeGaps(snapshot), previewId: snapshot.previewId, projectId: snapshot.projectId,
    origin: snapshot.origin, reuse: snapshot.reuse, versions: snapshot.profile.versions,
    combinations: combinations(snapshot.profile, snapshot.plan.cases) };
}

export async function draftHttp(input, origin = 'WORKBENCH') {
  const remote = origin === 'WORKBENCH' && input?.allowRemote === true;
  const request = (remote ? webDraft : localDraft).parse(input);
  const { allowRemote, candidate, previewId, ...scope } = request;
  const { preview, pair } = await loadPair(scope);
  if (previewId !== preview.previewId) throw Error('版本、入口、契约或规则有变化，请重新预览');
  const { profile } = preview;
  const draft = remote
    ? await generate(profile, { env: deepseekConfig({ approved: allowRemote }), allowRemote: true })
    : { version: 1, profile, source: 'CANDIDATE', ...recognizePlan(profile, candidate) };
  const saved = store('plans').save(freezeContract({
    ...draft, hints: changeHints(profile, pair.files), projectId: scope.projectId, scope, origin, previewId
  }));
  return describe(saved);
}

export const reuseRequest = z.object({
  planId: digest, runId: digest, target: sha, confirmRules: z.literal(true)
}).strict();

export async function reuseHttp(input, origin = 'WORKBENCH') {
  const { planId, runId, target } = reuseRequest.parse(input);
  const previous = aiArchive.httpSource(planId, runId);
  const original = store('plans').read(planId);
  const { projectId, plan } = original;
  const scope = httpScope.parse({ ...original.scope, base: original.scope.target, target });
  const { profile, previewId } = await previewHttp(scope);
  const draft = freezeContract({ version: 1, source: 'REUSED', projectId, plan, scope, profile, previewId, origin,
    reuse: { planId, runId, previous, rulesConfirmed: true } });
  aiArchive.checkReuse(draft);
  return describe(store('plans').save(draft));
}

async function checked(planId, previewId) {
  const snapshot = store('plans').read(planId);
  const scope = httpScope.parse(snapshot.scope);
  if (scope.projectId !== snapshot.projectId || snapshot.previewId !== previewId) throw Error('审批与接口预览不一致');
  const { pair, preview } = await loadPair(scope);
  if (preview.previewId !== previewId) throw Error('范围已变化，请重新生成计划');
  checkTrace(snapshot);
  if (snapshot.source === 'REUSED' || snapshot.reuse) aiArchive.checkReuse(snapshot);
  if (!reviewContract(snapshot, pair.profile).manifestFrozen) throw Error('计划没有冻结清单');
  return { snapshot, pair };
}

export async function reviewHttp(input) {
  const { planId } = selected.pick({ planId: true }).parse(input);
  const { snapshot } = await checked(planId, store('plans').read(planId).previewId);
  return describe(snapshot);
}

export async function readHttpSources(input) {
  const { planId, previewId } = selected.parse(input);
  const { pair } = await checked(planId, previewId);
  return pair.files.map((bytes, i) => ({ ...pair.profile.versions[i], source: bytes.toString('utf8') }));
}

export async function reviseHttp(input) {
  const { planId, previewId, mode, candidate } = selected.extend({
    mode: z.enum(['sample', 'combine', 'edit', 'changes']), candidate: z.string().max(64000).optional()
  }).parse(input);
  const { snapshot } = await checked(planId, previewId);
  const { profile, scope, projectId } = snapshot;
  let next;
  if (mode === 'edit') {
    const { plan } = recognizePlan(profile, candidate);
    if (JSON.stringify(plan) === JSON.stringify(snapshot.plan)) throw Error('计划内容没有变化');
    next = { version: 1, source: 'REVISION', profile, plan, parentPlanId: planId, reason: '人工修订接口场景与输入' };
  } else next = mode === 'changes' ? supplementChanges(snapshot) : mode === 'sample' ? supplement(snapshot) : combinePlan(snapshot);
  return describe(store('plans').save(freezeContract({
    ...next, hints: snapshot.hints, scope, projectId, previewId, origin: 'WORKBENCH'
  })));
}

// Only the local workbench can grant execution. The grant binds one immutable manifest to one caller.
export async function authorizeHttp(input) {
  const { planId, approvedPlan, previewId, channel } = approval.extend({
    channel: z.enum(['WORKBENCH', 'MCP'])
  }).parse(input);
  if (planId !== approvedPlan) throw Error('审批摘要与计划不符');
  await checked(planId, previewId);
  const issuedAt = Date.now();
  const { planId: approvalId } = store('approvals').save({
    issuedAt, expiresAt: issuedAt + 600000, channel, previewId, approvedPlan, trustedCode: true, nonce: randomUUID()
  });
  return { approvalId, planId, channel, expiresAt: issuedAt + 600000 };
}

export async function executeHttp(input, origin = 'WORKBENCH') {
  const { planId, approvalId } = agentRun.parse(input);
  const approvals = store('approvals');
  const grant = approvals.read(approvalId);
  if (grant.approvedPlan !== planId || grant.channel !== origin || grant.trustedCode !== true)
    throw Error('审批不属于此计划或执行入口');
  const { pair, snapshot } = await checked(planId, grant.previewId);
  const time = new Date();
  if (time.getTime() < grant.issuedAt || time.getTime() >= grant.expiresAt) throw Error('审批已过期');
  try {
    writeFileSync(join(approvals.directory, approvalId + '.claimed'), time.toISOString(), { flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('本次审批已使用，请重新核对并授权');
    throw error;
  }
  const result = await runPair(snapshot, pair, { approve: grant.approvedPlan, trustCode: grant.trustedCode });
  const { planId: runId } = store('runs').save({
    approvedPlan: planId, approvalId, time: time.toISOString(), trustedCode: true, origin, result
  });
  return { planId, runId, changes: result.rows.map(({ id, change }) => ({ id, change })) };
}
