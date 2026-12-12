import assert from 'node:assert/strict';
import { history, reconcile } from './history.mjs';
import { PlanStore } from './plans.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = mkdtempSync(join(tmpdir(), 'history-'));
const store = new PlanStore(join(folder, 'plans'));
const directory = join(folder, 'runs');
const cases = ['A', 'B'].map(id => ({ id, revision: 1, title: id, types: [id] }));
const analysis = { baseSha: 'base', targetSha: 'target',
  recommendations: cases.map(item => ({ ...item, caseId: item.id })) };
const plan = store.confirm(store.draft(analysis, { cases }).planId);
const first = { caseId: 'A', revision: 1, status: 'PASS' };
const second = { caseId: 'B', revision: 1, status: 'PASS' };
const run = { planId: plan.planId, sha: 'target', results: [first, second] };
assert.equal(reconcile(plan, run).status, 'PASS');
assert.equal(reconcile(plan, { ...run, results: [first] }).counts.MISSING, 1);
for (const status of ['FAIL', 'ERROR', 'SKIPPED']) {
  const output = reconcile(plan, { ...run, results: [first, { ...second, status }] });
  assert.equal(output.counts[status], 1);
  assert.equal(output.status, status === 'SKIPPED' ? 'INCOMPLETE' : status);
}
const conflict = reconcile(plan, { ...run, results: [first, first, { ...second, revision: 2 }] });
assert.equal(conflict.status, 'INCOMPLETE');
assert.equal(conflict.counts.MISSING, 2);
assert.equal(conflict.unmatched.length, 3);

function record(name, content) {
  const stage = join(directory, 'group', name);
  mkdirSync(stage, { recursive: true });
  writeFileSync(join(stage, 'run.json'), content);
}
record('first', JSON.stringify(run));
record('repeat', JSON.stringify(run));
record('control', JSON.stringify({ ...run, sha: 'base' }));
record('legacy', JSON.stringify({ results: [first] }));
record('incomplete', '{');
const archive = history({ directory, store });
assert.equal(archive.reports.length, 4);
assert.equal(archive.warnings.length, 1);
assert.equal(archive.reports.filter(item => item.role === 'BASE').length, 1);
assert.equal(history({ directory, store, sha: 'target', planId: plan.planId }).reports.length, 2);
console.log('History reconciliation and archive filtering passed.');
