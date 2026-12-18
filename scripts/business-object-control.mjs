import './freeze-business-junit.mjs';
import { root } from './runtime.mjs';
import { handleBusiness } from './business-junit-service.mjs';
import { readTrace } from './plan-trace.mjs';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// Post-study local control only. Select domain corners without looking at
// model arguments, production output or branch answers.
const dir = join(root, '.local/business-junit-v2');
process.env.REGRESSION_PROJECTS = join(dir, 'registry.json');
process.env.VR_GENERATED_ARCHIVE = join(dir, 'archive');
const path = name => join(dir, 'math-evidence', name);
const read = name => JSON.parse(readFileSync(path(name + '.json')));
const save = (name, data) => {
  writeFileSync(path('control-' + name + '.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  return data;
};
assert.equal(readTrace(read('failure-0').traceId).outcome, 'REJECTED');
const input = read('input');
const points = input.spec.fields.reduce((rows, f) => rows.flatMap(row => [f.min, f.max].map(n => [...row, n])), [[]]);
if (process.argv[2] === 'draft') {
  const methods = points.slice(0, input.spec.count).map((args, i) => ({
    risk: 'Lexicographic domain corner', code: '@Test void testCorner' + i + '() { assertEquals(EXPECTED, Subject.call(' + args.join(', ') + ')); }'
  }));
  const plan = save('draft', await handleBusiness('draft', { ...input, previewId: read('preview').previewId,
    candidate: JSON.stringify({ objective: 'Local construction check; no AI credit', methods }) }));
  assert.ok(plan.cases.every(c => c.source === 'CANDIDATE'));
  console.log(plan.code);
} else if (process.argv[2] === 'execute') {
  const plan = read('control-draft');
  const exec = async (name, p) => save(name, await handleBusiness('execute', {
    planId: p.planId, approvedPlan: p.planId, trustCode: true }));
  const file = await handleBusiness('export', { planId: plan.planId, approvedPlan: plan.planId });
  assert.equal(file.code, plan.code);
  writeFileSync(path('GeneratedRegressionTest.java'), file.code, { flag: 'wx' });
  const first = await exec('run', plan);
  console.log('Control', first.outcomes.map(o => o.status), first.base.coverage);
  const next = save('reuse', await handleBusiness('reuse', { planId: plan.planId, runId: first.runId,
    target: read('protocol').fixed, confirmRules: true }));
  assert.equal(plan.code, next.code);
  console.log('Control replay', (await exec('replay', next)).outcomes.map(o => o.status));
}
