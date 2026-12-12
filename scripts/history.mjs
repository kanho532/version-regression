import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PlanStore } from './plans.mjs';
import { root } from './runtime.mjs';

export function reconcile(plan, run) {
  if (plan.planId !== run.planId || plan.status !== 'CONFIRMED') {
    throw new Error('Mismatched run and plan');
  }
  const selected = plan.items.filter(item => item.selected);
  const unmatched = [...run.results];
  const items = selected.map(item => {
    const matches = run.results.filter(result =>
      result.caseId === item.caseId && result.revision === item.revision);
    const row = { caseId: item.caseId, title: item.title, revision: item.revision };
    if (matches.length !== 1) {
      return { ...row, status: 'MISSING', reason: matches.length ? 'DUPLICATE' : 'NO_RESULT' };
    }
    const result = matches[0];
    unmatched.splice(unmatched.indexOf(result), 1);
    if (!['PASS', 'FAIL', 'ERROR', 'SKIPPED'].includes(result.status)) {
      throw new Error('Unknown result status for ' + item.caseId);
    }
    return { ...row, status: result.status, result };
  });
  const counts = { PASS: 0, FAIL: 0, ERROR: 0, SKIPPED: 0, MISSING: 0 };
  for (const item of items) counts[item.status]++;
  let status = 'PASS';
  if (!items.length || counts.MISSING || counts.SKIPPED || unmatched.length) status = 'INCOMPLETE';
  if (counts.FAIL) status = 'FAIL';
  if (counts.ERROR || run.error) status = 'ERROR';
  const { targetSha, baseSha } = plan.analysis;
  let role = 'COMPARISON';
  if (run.sha === targetSha) role = 'TARGET';
  else if (run.sha === baseSha) role = 'BASE';
  return { status, role, targetSha, counts, items, unmatched };
}

function directories(path) {
  return readdirSync(path, { withFileTypes: true }).filter(entry => entry.isDirectory());
}

export function history({ directory = join(root, '.local', 'runs'), planId, sha, store = new PlanStore() } = {}) {
  const reports = [];
  const warnings = [];
  const plans = new Map();
  let groups;
  try {
    groups = directories(directory);
  } catch (error) {
    if (error.code === 'ENOENT') return { reports, warnings };
    throw error;
  }
  for (const group of groups) {
    const groupPath = join(directory, group.name);
    for (const stage of directories(groupPath)) {
      const runId = group.name + '/' + stage.name;
      const path = join(groupPath, stage.name, 'run.json');
      try {
        const run = JSON.parse(readFileSync(path, 'utf8'));
        if (planId && planId !== run.planId) continue;
        if (sha && run.sha !== sha) continue;
        const recordedAt = run.finishedAt ?? statSync(path).mtime.toISOString();
        if (!run.planId) {
          reports.push({ runId, recordedAt, ...run, status: 'LEGACY', role: 'UNKNOWN' });
          continue;
        }
        if (!plans.has(run.planId)) plans.set(run.planId, store.read(run.planId));
        const plan = plans.get(run.planId);
        const scope = plan.analysis.projectId ? 'project:' + plan.analysis.projectId
          : run.dataset === 'order-fixture/1' ? 'fixture:' + group.name : 'plan:' + run.planId;
        reports.push({ runId, recordedAt, planId: run.planId, sha: run.sha, dataset: run.dataset, scope,
          browser: run.browser, error: run.error, source: run.source, coverage: run.coverage, ...reconcile(plan, run) });
      } catch (error) {
        warnings.push({ runId, message: error.message });
      }
    }
  }
  reports.sort((left, right) => right.recordedAt.localeCompare(left.recordedAt));
  return { reports, warnings };
}
