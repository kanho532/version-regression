import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { history } from './history.mjs';
import { PlanStore } from './plans.mjs';
import { root } from './runtime.mjs';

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
  }));
  return { total: reports.length, runs, warnings };
}

export function explainRun({ runId, caseId }) {
  const { reports, warnings } = history();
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
  const cases = selection.map(item => {
    const execution = report.items.find(entry => entry.caseId === item.caseId);
    const result = execution?.result;
    const evidence = [];
    for (const [key, name] of [['trace', 'trace.zip'], ['screenshot', 'failure.png']]) {
      if (result?.[key] !== name) continue;
      evidence.push({ kind: key, ...evidenceFile(runId, item.caseId, name) });
    }
    return {
      ...item, status: execution?.status ?? 'NOT_SELECTED', reason: execution?.reason,
      oracle: result?.oracle, assertions: result?.assertions ?? [], error: result?.error, evidence,
      test: result?.test, fingerprint: result?.fingerprint,
      diagnostics: result?.diagnostics ?? [],
    };
  });
  const { items, ...summary } = report;
  return { ...summary, baseSha: plan.analysis.baseSha, cases };
}

export function getImpact({ planId, caseId }) {
  const plan = new PlanStore().read(planId);
  const items = plan.items.filter(item => !caseId || item.caseId === caseId);
  if (!items.length && caseId) throw new Error('Unknown case ID in this plan');
  const { baseSha, targetSha, changes, serviceChanges, unboundTypes, removedTypes, diagnostics } = plan.analysis;
  return { planId, status: plan.status, baseSha, targetSha, changes, serviceChanges, unboundTypes, removedTypes, diagnostics, items };
}
