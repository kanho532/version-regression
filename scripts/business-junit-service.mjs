import { join, resolve } from 'node:path';
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { execFile } from 'node:child_process';
import { z } from 'zod';
import { projects, projectCatalog, analyzeVersions } from './analysis-service.mjs';
import { readGraph, buildGraph, focusGraph } from './change-context.mjs';
import { suggestions, publishSuite } from './junit-lifecycle.mjs';
import { preflight } from './junit-repair.mjs';
import { classpath } from './junit-build.mjs';
import { root, generatedArchive } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { checkTrace } from './plan-trace.mjs';
import { deepseekConfig } from './deepseek-plan.mjs';
import { recognizeJUnit } from './junit-design.mjs';
import { fingerprint } from './plan-format.mjs';
import { businessScope, previewBusiness, generateBusiness, freezeBusiness, recognizeBusiness } from './business-junit-design.mjs';
import { libraryHash } from './junit-libraries.mjs';
import { executeBusiness } from './business-junit-run.mjs';
import { freezeSource, recognizeSource } from './junit-author.mjs';
import { author, authorPreview, extendSource, progress, sourcePreflight } from './junit-feedback.mjs';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const scope = z.object({ projectId: z.string().regex(/^[\w-]+$/), base: sha, target: sha, analysisId: digest.optional(),
  graphId:digest.optional(), budget:z.number().int().min(2048).max(16384).optional(), author:z.literal(true).optional(),
  spec: z.object({}).passthrough() }).strict();
const selected = z.object({ planId: digest }).strict();
export const businessSchemas = {
  suggestions: z.object({ analysisId: digest }).strict(),
  preflight: selected.extend({allowFeedback:z.literal(true).optional()}),
  extend: selected.extend({runId:digest,allowRemote:z.literal(true),allowCode:z.literal(true)}),
  compilation: z.object({ compilationId: digest }).strict(),
  promotion: selected.extend({ runId: digest }),
  publish: selected.extend({ runId: digest, approvedPlan: digest, catalogToken: digest, confirmRegression: z.boolean().optional() }),
  authorize: selected.extend({ approvedPlan: digest, trustCode: z.literal(true) }),
  authorized: selected.extend({ ticket: digest }),
  preview: scope,
  draft: z.union([scope.extend({ previewId: digest, candidate: z.string().min(1).max(64000) }),
    scope.extend({ previewId: digest, allowRemote: z.literal(true), allowCode:z.literal(true).optional() })]),
  review: selected, supplement: selected,
  export: selected.extend({ approvedPlan: digest }),
  execute: selected.extend({ approvedPlan: digest, trustCode: z.literal(true) }),
  reuse: selected.extend({ runId: digest, target: sha, confirmRules: z.literal(true), analysisId:digest.optional(), graphId:digest.optional() }),
  history: z.object({}).strict(), result: z.object({ runId: digest }).strict()
};
const schemas = businessSchemas;
const store = kind => new PlanStore(join(generatedArchive(), 'business-junit-' + kind));
const hash = value => fingerprint(JSON.stringify(value));
async function load({ projectId, base, target, spec, analysisId, graphId, budget, author:sourceMode, build=false }) {
  if(sourceMode&&!budget)throw Error('AI 源码模式需要选择变更源码预算');
  if((graphId&&!analysisId)||(budget&&!graphId&&!(sourceMode&&build&&analysisId)))throw Error('源码上下文需要匹配的版本分析和调用图');
  const project = (await projects()).find(p => p.id === projectId);
  if (!project) throw Error('需要已登记的 Git 项目');
  const repo = resolve(root, project.repo);
  const pair = businessScope(repo, base, target, spec);
  if (pair.profile.versions[0].sha !== base || pair.profile.versions[1].sha !== target) throw Error('版本标识不符');
  if (analysisId) {
    const { analysis } = new PlanStore(join(root,'.local/analyses')).read(analysisId);
    if (analysis.projectId !== projectId || analysis.baseSha !== base || analysis.targetSha !== target ||
        (analysis.module || '') !== (spec.module || '') || !analysis.impacts.some(i => i.affectedType === spec.type))
      throw Error('测试范围与版本分析不一致');
    if(graphId||build) {
      pair.focus=focusGraph(pair,analysis,graphId?readGraph(graphId,analysisId):buildGraph(repo,analysis,analysisId));
      pair.budget=budget;
    }
  }
  pair.repo=repo;
  let preview=budget?previewBusiness(pair):undefined;
  if(sourceMode)preview=authorPreview(pair,preview);
  const previewId = hash({ projectId, analysisId, profile: pair.profile, libraryHash, focus:pair.focus,
    budget, payload:preview?.modelPayload });
  return { ...pair, preview, previewId };
}

function history(plans, runs) {
  function recent(store) {
    return readdirSync(store.directory).filter(f => /^[a-f0-9]{64}\.json$/.test(f))
      .map(f => ({ id: f.slice(0, -5), time: statSync(join(store.directory, f)).mtimeMs }))
      .sort((a, b) => b.time - a.time).slice(0, 60).map(({ id }) => store.read(id));
  }
  const executions = recent(runs);
  return recent(plans).map(p => ({ planId: p.planId, projectId: p.projectId, method: p.profile.spec.method,
    type: p.profile.spec.type, mode: p.profile.spec.mode, count: p.cases.length,
    runs: executions.filter(e => e.approvedPlan === p.planId).map(e => ({ runId: e.planId, time: e.time })) }));
}

function origin(snapshot, plans, runs) {
  let current = snapshot;
  while (current.reuse) {
    const parent = plans.read(current.reuse.planId);
    const record = runs.read(current.reuse.runId);
    if (record.approvedPlan !== parent.planId || record.result.codeHash !== parent.codeHash ||
        record.result.outcomes.some(o => ['INCONCLUSIVE', 'UNSTABLE'].includes(o.status)) ||
        parent.projectId !== current.projectId || parent.profile.versions[1].sha !== current.profile.versions[0].sha ||
        !isDeepStrictEqual(parent.profile.spec, current.profile.spec) || current.codeHash !== parent.codeHash ||
        !isDeepStrictEqual(parent.plan, current.plan) || !isDeepStrictEqual(parent.cases, current.cases))
      throw Error('复用必须保持已审核测试、项目、判据与稳定的原目标');
    current = parent;
  }
  if (current.model && !current.traceId) throw Error('缺少模型响应记录');
  checkTrace(current);
}

export async function handleBusiness(action, input) {
  if (!Object.hasOwn(schemas, action)) throw Error('未知 JUnit 操作');
  const data = schemas[action].parse(input);
  const plans = store('plans'), runs = store('runs');
  if (action === 'suggestions') return suggestions(await projects(), data.analysisId);
  if (action === 'compilation') return store('compilations').read(data.compilationId);
  if (action === 'authorized') {
    const tickets = store('tickets');
    const ticket = tickets.read(data.ticket);
    if (ticket.approvedPlan !== data.planId || Date.now() >= ticket.expires) throw Error('审批过期或计划不匹配');
    writeFileSync(join(tickets.directory, data.ticket + '.used'), String(Date.now()), { flag: 'wx' });
    return handleBusiness('execute', { planId: data.planId, approvedPlan: data.planId, trustCode: true });
  }
  if (action === 'history') return history(plans, runs);
  if (action === 'result') return runs.read(data.runId);
  if (action === 'preview' || action === 'draft') {
    const pair = await load({...data,build:!!data.analysisId});
    const { profile, inventories, previewId } = pair;
    if (action === 'preview') return { ...(pair.preview??previewBusiness(pair)), previewId, libraryHash };
    if (data.previewId !== previewId) throw Error('项目或规则变化，请重新预览');
    if(data.allowRemote&&data.budget&&!data.allowCode) throw Error('发送源码片段和依赖信息需要单独授权');
    const payload=pair.preview?.modelPayload;
    if(data.author&&!data.allowRemote)throw Error('AI 源码模式需要授权模型调用');
    const draft = data.author ? await author(pair) : data.allowRemote
      ? await generateBusiness(profile, { allowRemote: true, env: deepseekConfig({ approved: true }) },payload)
      : { profile, ...recognizeBusiness(profile, data.candidate) };
    const freeze=data.author?freezeSource:freezeBusiness;
    return plans.save(freeze({ ...draft, author:data.author, version: 3, projectId: data.projectId, analysisId: data.analysisId,
      focus:pair.focus,budget:pair.budget,contextHash:payload&&data.allowRemote?hash(payload):undefined,previewId, libraryHash }, inventories));
  }
  const snapshot = plans.read(data.planId);
  const { profile, projectId, plan, model } = snapshot;
  const [base, target] = profile.versions.map(v => v.sha);
  origin(snapshot, plans, runs);
  const pair = await load({ projectId, base, target, spec: profile.spec, analysisId: snapshot.analysisId,
    graphId:snapshot.focus?.graphId,budget:snapshot.budget,author:snapshot.author });
  if(!isDeepStrictEqual(pair.focus,snapshot.focus))throw Error('变更范围与已审核记录不匹配');
  if (pair.previewId !== snapshot.previewId || !isDeepStrictEqual(pair.profile, profile) || snapshot.libraryHash !== libraryHash)
    throw Error('归档与当前源码或依赖不一致');
  const parsed = snapshot.author ? recognizeSource({...profile,spec:{...profile.spec,count:plan.methods.length}},
    JSON.stringify({objective:plan.objective,methods:plan.methods.map(({code,risk,args})=>({code,risk,args}))})).plan :
    recognizeJUnit(profile, JSON.stringify({ objective: plan.objective,
    methods: plan.methods.map(({ code, risk }) => ({ code, risk })) })).plan;
  const freeze=snapshot.author?freezeSource:freezeBusiness;
  const rebuilt = freeze({ version: snapshot.version, adapters: snapshot.adapters, profile, plan: parsed, model }, pair.inventories, !!snapshot.parentPlanId,
    snapshot.reuse ? snapshot.cases.slice(parsed.methods.length) : undefined);
  for (const k of ['plan', 'branches', 'cases', 'code', 'codeHash']) {
    if (!isDeepStrictEqual(rebuilt[k], snapshot[k])) throw Error('重新生成的审核内容发生变化 ' + k);
  }
  if (snapshot.recoveredJars) classpath({jars:snapshot.recoveredJars});
  if (action === 'review') return snapshot;
  if (action === 'preflight') return snapshot.author?sourcePreflight(pair,snapshot,data.allowFeedback):preflight(pair, snapshot);
  if (action === 'extend') {
    if(!snapshot.author)throw Error('需要 AI 源码计划');
    return extendSource(pair,snapshot,data.runId);
  }
  if (action === 'promotion') {
    const record = runs.read(data.runId);
    if (record.approvedPlan !== snapshot.planId) throw Error('运行与计划不匹配');
    const { token, version } = await projectCatalog(projectId);
    return { catalogToken: token, version, outcomes: record.result.outcomes };
  }
  if (action === 'reuse') {
    const range={projectId,base:target,target:data.target};
    const analysisId=data.analysisId??(snapshot.focus?(await analyzeVersions({...range,module:profile.spec.module})).analysisId:undefined);
    const sourceOptions=snapshot.author?{author:true,budget:snapshot.budget}:{};
    const next = await load({ ...range, spec: profile.spec, analysisId,graphId:data.graphId,build:!!snapshot.focus,...sourceOptions });
    for (const jar of snapshot.recoveredJars ?? []) {
      const prefix=jar.gav.slice(0,jar.gav.lastIndexOf(':')+1);
      if (next.profile.versions.some(v=>v.build.jars.some(j=>j.gav.startsWith(prefix) && j.sha256!==jar.sha256)))
        throw Error('补齐的依赖与新版本冲突，请重新生成并审核');
    }
    const reused = freeze({ version: 3, projectId, model, plan, ...sourceOptions, adapters: snapshot.adapters, profile: next.profile, libraryHash,
      recoveredJars: snapshot.recoveredJars,
      analysisId,focus:next.focus,previewId: next.previewId, reuse: { planId: data.planId, runId: data.runId } },
    next.inventories, false, snapshot.cases.slice(plan.methods.length));
    origin(reused, plans, runs);
    return plans.save(reused);
  }
  if (action === 'supplement') {
    if(snapshot.author)throw Error('AI 源码计划请在执行后按实测缺口补测');
    const { planId, cases, branches, code, codeHash, ...draft } = snapshot;
    if (snapshot.reuse || snapshot.parentPlanId || !branches.additions.length) throw Error('当前计划没有可用补测');
    return plans.save(freezeBusiness({ ...draft, parentPlanId: planId }, pair.inventories, true));
  }
  if (data.approvedPlan !== snapshot.planId) throw Error('审核摘要不匹配');
  if (action === 'publish') return publishSuite((await projects()).find(p => p.id === projectId), snapshot, data);
  if (action === 'authorize') {
    const expires = Date.now() + 600000;
    const { planId: ticket } = store('tickets').save({ approvedPlan: data.planId, nonce: randomUUID(), expires });
    return { ticket, planId: data.planId, expires };
  }
  if (action === 'export') return { name: 'GeneratedRegressionTest.java', code: snapshot.code, codeHash: snapshot.codeHash };
  const result = executeBusiness(pair.repo, snapshot, data);
  if(snapshot.author)result.progress=progress(snapshot,result);
  if (snapshot.reuse && !isDeepStrictEqual(runs.read(snapshot.reuse.runId).result.target.rounds[0].rows, result.base.rounds[0].rows))
    throw Error('复用基线结果变化，请重新检查');
  const record = runs.save({ approvedPlan: snapshot.planId, time: new Date().toISOString(), result });
  return { runId: record.planId, ...result };
}

// Keep javac and both JVMs off the workbench event loop. The child accepts
// JSON on stdin only. No request value becomes an executable or a file path.
export function businessWorker(action, input) {
  if (!Object.hasOwn(schemas, action)) throw Error('未知 JUnit 操作');
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [join(root, 'scripts/business-junit-service.mjs'), action],
      { cwd: root, timeout: 600000, maxBuffer: 8388608, windowsHide: true }, (error, stdout, stderr) => {
        if (error) return reject(Error(stderr.trim().slice(-2400) || 'JUnit 任务未完成'));
        try { resolve(JSON.parse(stdout)); } catch { reject(Error('JUnit 响应无法解析')); }
      });
    child.stdin.on('error', reject);
    child.stdin.end(JSON.stringify(input));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    let raw = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) raw += chunk;
    console.log(JSON.stringify(await handleBusiness(process.argv[2], JSON.parse(raw.replace(/^\uFEFF/, '')))));
  } catch (error) {
    console.error((error.stderr || error.message).toString().slice(-2400));
    process.exitCode = 1;
  }
}
