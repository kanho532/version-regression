import { sourceCheck, testIndex } from './test-source.mjs';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { history } from './history.mjs';
import { PlanStore } from './plans.mjs';
import { root } from './runtime.mjs';
import { replayCoverage } from './priority.mjs';

function evidenceFile(runId, caseId, name) {
  const parts = [...runId.split('/'), caseId];
  if (parts.length !== 3 || !parts.every(part => /^[\w-]+$/.test(part))) return { available: false };
  let path = root;
  for (const part of ['.local', 'runs', ...parts]) {
    path = join(path, part);
    if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) return { available: false };
  }
  path = join(path, name);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.nlink !== 1 || !stat.size) return { available: false };
  return { path, available: true, bytes: stat.size };
}

export function listRuns({ planId, sha, offset = 0, limit = 20 }) {
  const { reports, warnings } = history({ planId, sha });
  const runs = reports.slice(offset, offset + limit).map(report => ({
    runId: report.runId, recordedAt: report.recordedAt, planId: report.planId,
    sha: report.sha, role: report.role, status: report.status, counts: report.counts,
    scope: report.scope, dataset: report.dataset,
  }));
  return { total: reports.length, runs, warnings };
}

export function observedRoutes(paths, stacks, role) {
  return paths.filter(route => route.side === role
    && stacks.some(stack => {
      if (!route.calls.length || stack.length <= route.calls.length) return false;
      const end = stack.at(-1);
      if (end.type !== route.changed.type || end.signature !== route.changed.signature) return false;
      const start = stack.length - route.calls.length - 1;
      return route.calls.every((edge, i) => {
        const frame = stack[start + i];
        return edge.kind === 'CALL' && frame.type === edge.from.type &&
          frame.signature === edge.from.signature && frame.line === edge.line;
      });
    }));
}

export function explainRun({ runId, caseId }, { reports, warnings } = history()) {
  const report = reports.find(item => item.runId === runId);
  if (!report) {
    const warning = warnings.find(item => item.runId === runId);
    throw new Error(warning?.message ?? 'Unknown run ID');
  }
  if (report.status === 'LEGACY') {
    throw new Error('Legacy run has no frozen plan. Selection reasons are unavailable.');
  }
  const plan = new PlanStore().read(report.planId);
  const selection = plan.items.filter(item => !caseId || item.caseId === caseId);
  if (!selection.length) throw new Error('Unknown case ID in this plan');
  const baseline = new Map(plan.schedule?.evidence.map(item => [item.caseId, item]));
  const snapshot = report.role === 'TARGET' ? plan.analysis.targetTests : report.role === 'BASE' ? plan.analysis.baseTests : null;
  const methods = testIndex(snapshot);
  const cases = selection.map(item => {
    const execution = report.items.find(entry => entry.caseId === item.caseId);
    const result = execution?.result;
    const comparison = baseline.has(item.caseId) && report.role === 'TARGET' && report.sha === plan.analysis.targetSha
      ? compareBaseline(baseline.get(item.caseId), { ...item, status: execution?.status, test: result?.test }, report.dataset)
      : undefined;
    const evidence = [];
    for (const [key, name] of [['trace', 'trace.zip'], ['screenshot', 'failure.png']]) {
      if (result?.[key] !== name) continue;
      evidence.push({ kind: key, ...evidenceFile(runId, item.caseId, name) });
    }
    const stacks = result?.stacks ?? [];
    return {
      testSource: snapshot && result?.test ? methods.get(result.test) ?? null : undefined,
      baselineComparison: comparison, stacks, observedPaths: observedRoutes(item.methodPaths ?? [], stacks, report.role),
      ...item, status: execution?.status ?? 'NOT_SELECTED', reason: execution?.reason,
      oracle: result?.oracle, assertions: result?.assertions ?? [], error: result?.error, evidence,
      test: result?.test, fingerprint: result?.fingerprint, coverage: result?.coverage,
      diagnostics: result?.diagnostics ?? [],
    };
  });
  const { items, ...summary } = report;
  const seeds = new Set(selection.flatMap(item => item.reasons.map(reason => reason.seed)));
  const methodChanges = (plan.analysis.changes ?? []).filter(c => seeds.has(c.type) && c.methods?.length)
    .map(({ type, methods }) => ({ type, methods }));
  const priority = !caseId && report.source?.isolated ? replayCoverage(cases) : undefined;
  return { ...summary, baseSha: plan.analysis.baseSha, schedule: plan.schedule, methodChanges, priority, cases };
}

export function compareRuns(input) {
  return comparisonEvidence(input).comparison;
}

export function comparisonEvidence({ baseRun, targetRun }) {
  if (baseRun === targetRun) throw Error('请选择两次不同的运行');
  const archive = history();
  const base = explainRun({ runId: baseRun }, archive);
  const target = explainRun({ runId: targetRun }, archive);
  return { base, target, comparison: compareReports(base, target) };
}

function classify(before, after, reason) {
  if (reason) return 'UNCOMPARABLE';
  if (before === 'PASS') return after === 'FAIL' ? 'NEW_FAILURE' : 'STABLE_PASS';
  return after === 'FAIL' ? 'PERSISTENT_FAILURE' : 'FIXED';
}

function compareBaseline(binding, result, dataset) {
  let reason;
  if (!binding?.status) reason = 'NO_BASELINE_VERDICT';
  else if (dataset !== 'surefire') reason = 'DIFFERENT_EXECUTOR';
  else if (![binding.status, result?.status].every(s => ['PASS', 'FAIL'].includes(s))) reason = 'NO_VERDICT';
  else if (binding.revision !== result.revision) reason = 'REVISION_CHANGED';
  else if (binding.test !== result.test) reason = 'CONTRACT_CHANGED';
  else if (binding.sourceCheck && binding.sourceCheck !== 'UNCHANGED') reason = binding.sourceCheck;
  return { outcome: classify(binding?.status, result?.status, reason), reason };
}

export function compareReports(base, target) {
  if (!base.scope || base.scope !== target.scope || !base.dataset || base.dataset !== target.dataset) {
    throw Error('运行来自不同项目、归档范围或执行器');
  }
  const index = report => new Map(report.cases.map(c => [c.caseId, c]));
  const before = index(base);
  const after = index(target);
  const counts = { NEW_FAILURE: 0, PERSISTENT_FAILURE: 0, FIXED: 0, STABLE_PASS: 0, UNCOMPARABLE: 0 };
  const cases = [];
  for (const caseId of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(caseId);
    const b = after.get(caseId);
    let reason;
    if (!a || !b) reason = 'CATALOG_CHANGED';
    else if (a.revision !== b.revision) reason = 'REVISION_CHANGED';
    else if (![a.status, b.status].every(s => ['PASS', 'FAIL'].includes(s))) reason = 'NO_VERDICT';
    else if (a.test !== b.test || a.oracle !== b.oracle || a.title !== b.title ||
      JSON.stringify([...a.types].sort()) !== JSON.stringify([...b.types].sort()) ||
      JSON.stringify(a.assertions.map(x => [x.field, x.expected])) !==
      JSON.stringify(b.assertions.map(x => [x.field, x.expected]))) reason = 'CONTRACT_CHANGED';
    if (!reason && (a.testSource !== undefined || b.testSource !== undefined)) {
      const check = sourceCheck(a.testSource, b.testSource);
      if (check !== 'UNCHANGED') reason = check;
    }
    const outcome = classify(a?.status, b?.status, reason);
    counts[outcome]++;
    cases.push({ caseId, title: (b ?? a).title, outcome, reason,
      before: a?.status ?? 'ABSENT', after: b?.status ?? 'ABSENT',
      beforeRevision: a?.revision, afterRevision: b?.revision });
  }
  return { baseRun: base.runId, targetRun: target.runId, baseSha: base.sha, targetSha: target.sha,
    scope: base.scope, dataset: base.dataset, counts, cases };
}

export function getImpact({ planId, caseId }) {
  const plan = new PlanStore().read(planId);
  const items = plan.items.filter(item => !caseId || item.caseId === caseId);
  if (!items.length && caseId) throw new Error('Unknown case ID in this plan');
  const { baseSha, targetSha, changes, serviceChanges, unboundTypes, removedTypes, diagnostics } = plan.analysis;
  return { planId, status: plan.status, schedule: plan.schedule, baseSha, targetSha, changes, serviceChanges, unboundTypes, removedTypes, diagnostics, items };
}

export function explainSchedule({ planId, runId, caseId }, store = new PlanStore(), lookup = explainRun) {
  const plan = store.read(planId);
  if (!plan.schedule) throw Error('计划没有基线排序记录');
  const { targetSha } = plan.analysis;
  const { parentPlanId, strategy, baseSha, totalLines, steps, evidence } = plan.schedule;
  const original = store.execution(parentPlanId, targetSha);
  const positions = new Map(original.map((item, index) => [item.caseId, index + 1]));
  if (caseId && !positions.has(caseId)) throw Error('用例不在排序范围内');
  const run = runId ? lookup({ runId }) : null;
  if (run && (run.planId !== planId || run.sha !== targetSha || run.role !== 'TARGET')) {
    throw Error('运行与排序计划或目标提交不匹配');
  }
  const results = new Map(run?.cases.map(item => [item.caseId, item]));
  const bindings = new Map(evidence.map(item => [item.caseId, item]));
  const rows = steps.map(({ caseId: id, hit, added, cumulative }, index) => {
    const binding = bindings.get(id);
    const result = results.get(id);
    const row = { caseId: id, originalPosition: positions.get(id), scheduledPosition: index + 1,
      baseline: { ...binding, hit, added, cumulative } };
    if (run) {
      const coverage = result?.coverage;
      row.comparison = compareBaseline(binding, result, run.dataset);
      row.target = { status: result?.status ?? 'MISSING', test: result?.test,
        coverage: coverage && { hit: coverage.hit, total: coverage.total, missingFiles: coverage.missingFiles } };
    }
    return row;
  });
  const summary = { planId, parentPlanId, baseSha, targetSha, strategy, baselineLines: totalLines,
    selected: rows.length, rows: caseId ? rows.filter(row => row.caseId === caseId) : rows };
  if (run) {
    // Compare both permutations of the same verdicts. Imported XML does not establish chronology.
    const complete = rows.every(row => ['PASS', 'FAIL'].includes(row.target.status));
    const failures = rows.filter(row => row.target.status === 'FAIL');
    const first = key => complete && failures.length ? Math.min(...failures.map(row => row[key])) : null;
    const comparable = rows.every(row => row.comparison.outcome !== 'UNCOMPARABLE');
    const newFailures = rows.filter(row => row.comparison.outcome === 'NEW_FAILURE');
    const firstNew = key => comparable && newFailures.length ? Math.min(...newFailures.map(row => row[key])) : null;
    summary.replay = { runId, basis: 'TARGET_VERDICTS', actualOrderVerified: false, complete,
      comparable, observedNewFailures: newFailures.length, originalFirstNewFailure: firstNew('originalPosition'),
      scheduledFirstNewFailure: firstNew('scheduledPosition'),
      observedFailures: failures.length, originalFirstFailure: first('originalPosition'),
      scheduledFirstFailure: first('scheduledPosition') };
  }
  return summary;
}

// A Surefire file may contain multiple cases. Deduplicate only within one comparable case.
// Keep distinct local executions even when Maven produced byte-identical XML.
function countObservations(row, runs) {
  const representatives = new Map();
  for (const obs of row.observations) {
    if (obs.reason || !obs.fingerprint) continue;
    const run = runs.get(obs.runId);
    const prior = representatives.get(obs.fingerprint);
    const local = run.versionSource === 'LOCAL_MAVEN';
    const priorLocal = prior?.versionSource === 'LOCAL_MAVEN';
    if (!prior || (local && !priorLocal) || (local === priorLocal &&
        (run.recordedAt < prior.recordedAt || (run.recordedAt === prior.recordedAt && run.runId < prior.runId)))) {
      representatives.set(obs.fingerprint, run);
    }
  }
  for (const obs of row.observations) {
    const kept = representatives.get(obs.fingerprint);
    if (!obs.reason && kept && kept.runId !== obs.runId && runs.get(obs.runId).versionSource !== 'LOCAL_MAVEN') {
      obs.reason = 'DUPLICATE_REPORT';
      obs.duplicateOf = kept.runId;
    }
    if (obs.reason) row.excluded++;
    else if (obs.status === 'PASS') row.pass++;
    else row.fail++;
  }
}

// Use the selected run as a fixed contract. Never chain comparisons across revisions.
export function summarizeRepeats(anchor, reports, caseId) {
  const { runId, sha, scope, dataset } = anchor;
  if (!sha || !scope || !dataset) throw Error('缺少运行归档范围或提交信息');
  const rows = new Map(anchor.cases.filter(c => !caseId || c.caseId === caseId).map(c => [c.caseId, {
    caseId: c.caseId, title: c.title, revision: c.revision, pass: 0, fail: 0, excluded: 0, observations: []
  }]));
  if (!rows.size) throw Error('当前计划没有对应的用例');
  const seen = new Set();
  const runs = [];
  for (const report of [anchor, ...reports]) {
    if (report.sha !== sha || report.scope !== scope || report.dataset !== dataset || seen.has(report.runId)) continue;
    seen.add(report.runId);
    runs.push({ runId: report.runId, recordedAt: report.recordedAt, planId: report.planId,
      versionSource: report.source?.versionSource });
    const fingerprints = new Map(report.cases.map(item => [item.caseId, item.fingerprint]));
    for (const c of compareReports(anchor, report).cases) {
      const row = rows.get(c.caseId);
      if (!row) continue;
      const reason = report === anchor && ['PASS', 'FAIL'].includes(c.after) ? undefined : c.reason;
      const fingerprint = dataset === 'surefire' ? fingerprints.get(c.caseId) : undefined;
      row.observations.push({ runId: report.runId, status: c.after, reason, fingerprint });
    }
  }
  const counts = { MIXED: 0, ALL_FAIL: 0, ALL_PASS: 0, INSUFFICIENT: 0 };
  const runIndex = new Map(runs.map(r => [r.runId, r]));
  for (const row of rows.values()) {
    countObservations(row, runIndex);
    row.pattern = row.pass + row.fail < 2 ? 'INSUFFICIENT' : row.pass && row.fail ? 'MIXED'
      : row.fail ? 'ALL_FAIL' : 'ALL_PASS';
    counts[row.pattern]++;
  }
  return { runId, sha, scope, dataset, runs, counts, cases: [...rows.values()] };
}

export function repeatResults({ runId, caseId }) {
  const archive = history();
  const anchor = explainRun({ runId, caseId }, archive);
  const reports = archive.reports.filter(r => r.runId !== runId && r.status !== 'LEGACY' &&
    r.sha === anchor.sha && r.scope === anchor.scope && r.dataset === anchor.dataset)
    .map(r => explainRun({ runId: r.runId }, archive));
  return summarizeRepeats(anchor, reports, caseId);
}
