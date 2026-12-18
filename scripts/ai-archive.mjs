import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { generatedArchive } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { reviewContract, boundaryCoverage } from './contract-review.mjs';
import { pageChange, pageManifest } from './page-runner.mjs';
import { pairChange } from './http-pair.mjs';
import { checkTrace, readTrace } from './plan-trace.mjs';
import { inputCoverage } from './input-coverage.mjs';
import { fingerprint } from './plan-format.mjs';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const kind = z.enum(['page', 'contract']);
export const listSchema = {
  kind: kind.optional(), offset: z.coerce.number().int().nonnegative().default(0),
  limit: z.coerce.number().int().min(1).max(50).default(20)
};
export const detailSchema = { kind, planId: hash, runId: hash.optional() };

function ensure(ok, message = '运行记录和计划不一致') {
  if (!ok) throw Error(message);
}

function readImage(folder, name) {
  ensure(typeof name === 'string' && /^[a-f0-9]{64}\.png$/.test(name), '截图编号无效');
  const bytes = readFileSync(join(folder, 'page-evidence', name));
  ensure(fingerprint(bytes) + '.png' === name, '截图内容与摘要不符');
  return bytes;
}

function checkPage(folder, row, item, previous, result, seen) {
  ensure(row.expected === item.oracle.expected && row.requirement === item.requirement);
  const paired = result.protocol === 'PAGE_PAIR_V2';
  ensure(paired || result.protocol === undefined);
  ensure(Boolean(row.baseRepeat) === paired && Boolean(row.repeat) === (paired || row.target.status === 'FAIL'));
  const warnings = [];
  for (const stage of ['base', 'baseRepeat', 'target', 'repeat']) {
    const sample = row[stage];
    if (!sample && (stage === 'repeat' || stage === 'baseRepeat')) continue;
    if (paired) {
      ensure(sample.sha === result.versions[stage.startsWith('base') ? 0 : 1].sha);
      ensure(z.string().uuid().safeParse(sample.attemptId).success && !seen.has(sample.attemptId));
      seen.add(sample.attemptId);
      ensure(Number.isSafeInteger(sample.durationMs) && sample.durationMs >= 0 && Number.isFinite(Date.parse(sample.startedAt)));
      ensure(sample.cleanup === 'CLOSED' || (sample.status === 'ERROR' && ['NOT_CREATED', 'UNCONFIRMED'].includes(sample.cleanup)));
    }
    if (sample.status === 'ERROR') continue;
    ensure(typeof sample.actual === 'string' && sample.status === (sample.actual === row.expected ? 'PASS' : 'FAIL'));
    try {
      readImage(folder, sample.evidence);
    } catch {
      warnings.push(stage + ' 截图缺失或校验失败');
    }
  }
  if (previous) ensure(previous.id === row.id && previous.actual === row.previousActual);
  else ensure(row.previousActual === undefined);
  ensure(row.change === pageChange(row, previous));
  return warnings;
}

function checkContract(row, item) {
  ensure(['PASS', 'FAIL', 'REVIEW', 'ERROR'].includes(row.status));
  if (!row.step) return ['旧记录缺少请求快照，无法完整核对'];
  ensure(isDeepStrictEqual(row.step, item.steps[0]) && isDeepStrictEqual(row.requirement, item.requirement)
    && row.oracleSource === item.oracle.source);
  if (['PASS', 'FAIL'].includes(row.status) && row.checks[2]?.observed === 'object') {
    for (const { id, field, expected } of item.oracle.exact ?? []) {
      const actual = row.checks.slice(3).find(c => c.field === field)?.observed?.value;
      const exact = row.checks.slice(3).filter(c => c.field === 'exact:' + id);
      ensure(exact.length === 1 && exact[0].expected === expected && exact[0].pass === (actual === expected) &&
        exact[0].observed === (Number.isSafeInteger(actual) ? actual : 'not-integer'));
    }
  }
  if (row.status === 'FAIL') ensure(row.checks.some(c => c.pass === false));
  if (row.status === 'PASS') {
    ensure(row.checks.every(c => c.pass === true));
    ensure(row.checks[0]?.observed === 200 && row.checks[1]?.observed === 'application/json'
      && row.checks[2]?.observed === 'object');
    for (const field of item.oracle.required) {
      ensure(row.checks.slice(3).some(c => c.field === field && isDeepStrictEqual(c.expected, item.oracle.properties[field])));
    }
  }
  return [];
}

function checkPair(row, item, versions, seen, previous) {
  for (const [key, index] of [['base', 0], ['baseRepeat', 0], ['target', 1], ['repeat', 1]]) {
    const sample = row[key], version = versions[index];
    ensure(sample?.id === item.id && sample.sha === version.sha && sample.entryHash === version.entryHash);
    ensure(typeof sample.attemptId === 'string' && !seen.has(sample.attemptId));
    seen.add(sample.attemptId);
    ensure(sample.cleanup === 'STOPPED' && Number.isSafeInteger(sample.durationMs) && sample.durationMs >= 0);
    if (sample.status === 'ERROR') continue;
    ensure(sample.verified === true && checkContract(sample, item).length === 0);
  }
  ensure(row.change === pairChange(row, previous));
  return [];
}

export function createArchive(folder = generatedArchive()) {
  const store = (type, entity) => new PlanStore(join(folder, type + '-' + entity));
  function entries(type, entity, warnings) {
    const records = store(type, entity);
    const items = [];
    for (const file of readdirSync(records.directory)) {
      if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
      const id = file.slice(0, -5);
      try {
        const snapshot = records.read(id);
        items.push({ id, snapshot, savedAt: statSync(join(records.directory, file)).mtime.toISOString() });
      } catch {
        warnings.push({ kind: type, entity, id, reason: '摘要校验失败' });
      }
    }
    return items;
  }
  function list(input = {}) {
    const { kind, offset, limit } = z.object(listSchema).strict().parse(input);
    const warnings = [], plans = [];
    for (const type of kind ? [kind] : ['page', 'contract']) {
      const runs = entries(type, 'runs', warnings);
      for (const { id, snapshot, savedAt } of entries(type, 'plans', warnings)) {
        const history = runs.filter(r => r.snapshot.approvedPlan === id)
          .map(r => ({ runId: r.id, time: r.snapshot.time })).sort((a, b) => b.time.localeCompare(a.time));
        plans.push({ kind: type, planId: id, objective: snapshot.plan.objective,
          model: snapshot.model ?? snapshot.source, count: snapshot.plan.cases.length,
          savedAt, runs: history, latest: history[0]?.time ?? savedAt });
      }
    }
    plans.sort((a, b) => b.latest.localeCompare(a.latest) || a.planId.localeCompare(b.planId));
    return { total: plans.length, offset, plans: plans.slice(offset, offset + limit), warnings };
  }
  function httpSource(planId, runId) {
    ensure(hash.safeParse(runId).success, '需要指定来源运行');
    const source = detail({ kind: 'contract', planId, runId });
    ensure(source.httpReview && source.run.approval && !source.run.warnings.length &&
      source.run.rows.every(row => ['STILL_PASSING', 'STILL_FAILING', 'NEW_FAILURE', 'FIXED'].includes(row.change)),
      '缺少审批、观察不完整或结果不稳定，不能复用');
    return source.run.rows.map(({ id, target }) => ({ id, status: target.status, checks: target.checks }));
  }
  function pageSource(planId, runId) {
    ensure(hash.safeParse(runId).success, '需要指定来源运行');
    const record = detail({ kind: 'page', planId, runId });
    ensure(record.projectId && !record.run.warnings.length &&
      record.run.rows.every(row => ['STILL_PASSING', 'STILL_FAILING', 'NEW_FAILURE', 'FIXED'].includes(row.change)),
      '来源未登记、证据不全或存在未稳定复现的用例，不能直接复用');
    return record.run.rows.map(row => ({ id: row.id, actual: row.target.actual }));
  }
  function checkPageReuse(snapshot) {
    const { planId, runId, previous, rulesConfirmed } = snapshot.reuse ?? {};
    ensure(snapshot.source === 'REUSED' && rulesConfirmed === true && hash.safeParse(planId).success,
      '缺少页面复用来源或规则确认');
    const prior = store('page', 'plans').read(planId);
    ensure(snapshot.projectId === prior.projectId &&
      isDeepStrictEqual(snapshot.profile.versions[0], prior.profile.versions[1]) &&
      isDeepStrictEqual(snapshot.profile.operations, prior.profile.operations) &&
      isDeepStrictEqual(snapshot.plan, prior.plan) && isDeepStrictEqual(snapshot.manifest, prior.manifest) &&
      isDeepStrictEqual(previous, pageSource(planId, runId)), '页面复用清单与来源不一致');
  }
  function checkReuse(snapshot) {
    const { planId, runId, previous, rulesConfirmed } = snapshot.reuse;
    const prior = store('contract', 'plans').read(planId);
    const { base, target, ...scope } = snapshot.scope;
    const { base: oldBase, target: oldTarget, ...priorScope } = prior.scope;
    ensure(snapshot.source === 'REUSED' && rulesConfirmed === true && base === oldTarget && base !== target
      && snapshot.projectId === prior.projectId && isDeepStrictEqual(scope, priorScope)
      && isDeepStrictEqual(snapshot.profile.versions[0], prior.profile.versions[1])
      && isDeepStrictEqual(snapshot.profile.operations, prior.profile.operations)
      && isDeepStrictEqual(snapshot.plan, prior.plan)
      && isDeepStrictEqual(previous, httpSource(planId, runId)), '复用清单与来源不一致');
  }
  function detail(input) {
    const { kind, planId, runId } = z.object(detailSchema).strict().parse(input);
    const snapshot = store(kind, 'plans').read(planId);
    const profile = snapshot.profile;
    const page = kind === 'page';
    const pair = !page && profile.source === 'HTTP_PAIR';
    if (page && (snapshot.reuse || snapshot.source === 'REUSED')) checkPageReuse(snapshot);
    if (pair && (snapshot.reuse || snapshot.source === 'REUSED')) checkReuse(snapshot);
    const cases = page ? pageManifest(snapshot, profile) : reviewContract(snapshot, profile).cases;
    if (page) ensure(isDeepStrictEqual(snapshot.manifest, cases), '浏览器计划清单不一致');
    const data = { kind, planId, ...(pair && snapshot.scope && { httpReview: true, origin: snapshot.origin }), trace: checkTrace(snapshot, folder), projectId: snapshot.projectId, reuse: snapshot.reuse,
      rules: page ? profile.operations.map(op => op.rule) : pair && snapshot.scope ?
        profile.operations.map(op => ({ path: op.path, expect: op.expect, exact: op.exact })) : undefined, objective: snapshot.plan.objective, model: snapshot.model ?? snapshot.source,
      usage: snapshot.usage, attempts: snapshot.attempts, parentPlanId: snapshot.parentPlanId,
      reason: snapshot.reason, versions: page || pair ? profile.versions : [{ sha: profile.sha, file: profile.file }],
      sampling: inputCoverage(profile, cases), bounds: boundaryCoverage(profile, cases), skipped: profile.skipped, cases,
      scope: pair ? '仅比较已核对摘要的单文件 HTTP 服务与共同契约' : page ? '仅比较提交中的独立 HTML 快照' : '仅核对契约与本机响应，未验证服务部署版本' };
    if (!runId) return data;
    const run = store(kind, 'runs').read(runId);
    ensure(run.approvedPlan === planId, '所选运行不属于该计划');
    const { result } = run;
    if (pair) ensure(run.trustedCode === true && result.cleanup === 'REMOVED' && !!snapshot.manifest);
    ensure(page || pair ? isDeepStrictEqual(result.versions, profile.versions)
      : result.sha === profile.sha && result.deploymentVerified === false);
    let approval;
    if (pair && snapshot.scope) {
      const grant = store('contract', 'approvals').read(run.approvalId);
      const start = Date.parse(run.time);
      ensure(grant.previewId === snapshot.previewId && grant.approvedPlan === planId && grant.trustedCode === true
        && grant.channel === run.origin && start >= grant.issuedAt && start < grant.expiresAt);
      ensure(readFileSync(join(folder, 'contract-approvals', run.approvalId + '.claimed'), 'utf8') === run.time);
      approval = { approvalId: run.approvalId, channel: grant.channel, issuedAt: grant.issuedAt };
    }
    const rows = page ? result.results : result.rows;
    ensure(rows.length === cases.length);
    const warnings = [], seen = new Set();
    rows.forEach((row, i) => {
      const item = cases[i];
      ensure(row.id === item.id);
      const problems = page ? checkPage(folder, row, item, snapshot.reuse?.previous[i], result, seen)
        : pair ? checkPair(row, item, profile.versions, seen, snapshot.reuse?.previous[i]) : checkContract(row, item);
      for (const message of problems) warnings.push({ id: row.id, message });
    });
    return { ...data, run: { runId, time: run.time, browser: result.browser, approval, ...(pair && { runtime: result.runtime, cleanup: result.cleanup }), rows, warnings } };
  }
  function image(input) {
    const { runId, name } = z.object({ runId: hash, name: z.string().regex(/^[a-f0-9]{64}\.png$/) }).strict().parse(input);
    const run = store('page', 'runs').read(runId);
    ensure(run.result.results.some(row => [row.base, row.baseRepeat, row.target, row.repeat].some(s => s?.evidence === name)),
      '截图不属于该运行');
    return readImage(folder, name);
  }
  function trace(input) {
    const { traceId } = z.object({ traceId: hash }).strict().parse(input);
    return readTrace(traceId, folder);
  }
  return { list, detail, image, trace, httpSource, checkReuse, pageSource, checkPageReuse };
}

export const aiArchive = createArchive();
