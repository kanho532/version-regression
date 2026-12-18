import './verify-business-v2.mjs';
import { join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { root } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';
import { checkTrace, readTrace } from './plan-trace.mjs';
import { PlanStore } from './plans.mjs';
import { recognizeJUnit } from './junit-design.mjs';
import { freezeBusiness } from './business-junit-design.mjs';

const source = join(root, '.local/business-junit-v2/live-ui');
const dest = join(root, 'fixtures/business-junit/development');
if (process.argv[2] === '--capture') {
  const archive = join(source, 'archive');
  const runs = new PlanStore(join(archive, 'business-junit-runs'));
  const read = name => JSON.parse(readFileSync(join(source, name + '.json')));
  const draft = read('draft'), selected = read('selected');
  checkTrace(selected, archive);
  assert.equal(selected.parentPlanId, draft.planId);
  function evidence(plan, key) {
    const { runId, ...result } = read(key);
    const record = runs.read(runId);
    assert.equal(record.approvedPlan, plan.planId);
    assert.deepEqual(record.result, result);
    assert.equal(plan.codeHash, result.codeHash);
    return { runId, planId: plan.planId, ...result };
  }
  const data = { classification: 'DEVELOPMENT', profile: draft.profile,
    traceId: draft.traceId, trace: readTrace(draft.traceId, archive), cases: selected.cases,
    raw: evidence(draft, 'raw'), full: evidence(selected, 'run') };
  mkdirSync(dest, { recursive: true });
  writeFileSync(join(dest, 'evidence.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  for (const name of ['workbench.png', 'GeneratedRegressionTest.java'])
    writeFileSync(join(dest, name), readFileSync(join(source, name)), { flag: 'wx' });
}
const data = JSON.parse(readFileSync(join(dest, 'evidence.json')));
assert.equal(fingerprint(JSON.stringify(data.trace)), data.traceId);
assert.equal(fingerprint(JSON.stringify(data.profile)), data.trace.profileHash);
const { plan } = recognizeJUnit(data.profile, data.trace.replies.at(-1));
const empty = { names: [], decisions: [] };
for (const key of ['raw', 'full']) {
  const result = data[key];
  const snapshot = freezeBusiness({ profile: data.profile, plan, model: data.trace.model }, [empty, empty], false,
    key === 'raw' ? [] : data.cases.slice(plan.methods.length));
  assert.equal(snapshot.codeHash, result.codeHash);
  if (key === 'full') assert.equal(snapshot.code, readFileSync(join(dest, 'GeneratedRegressionTest.java'), 'utf8').replaceAll('\r\n', '\n'));
  for (const side of [result.base, result.target]) {
    assert.ok(side.stable);
    assert.deepEqual(side.rounds[0].rows, side.rounds[1].rows);
    assert.deepEqual(side.rounds[0].rows.map(r => r.test).sort(), snapshot.cases.map(c => 'GeneratedRegressionTest#' + c.name + '()').sort());
  }
  console.log('Developer demo', key, snapshot.cases.length, result.target.coverage, result.outcomes.filter(o => o.status !== 'PASS'));
}
