import './junit-freeze.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { root, git } from './runtime.mjs';
import { readTrace, checkTrace } from './plan-trace.mjs';
import { PlanStore } from './plans.mjs';
import { fingerprint } from './plan-format.mjs';
import { junitScope, verifyJUnit, recognizeJUnit } from './junit-design.mjs';

const study = join(root, '.local/junit-check');
const archive = join(study, 'archive');
const plans = new PlanStore(join(archive, 'junit-plans'));
const runs = new PlanStore(join(archive, 'junit-runs'));
const traces = readdirSync(join(archive, 'model-traces')).filter(name => name.endsWith('.json')).map(name => {
  const traceId = name.slice(0, -5);
  const { time, durationMs, outcome, attempts, profileHash } = readTrace(traceId, archive);
  return { traceId, time, durationMs, outcome, attempts, profileHash };
});
for (const id of ['zxing', 'io', 'alg']) {
  const dir = join(study, id + '-evidence');
  const read = name => readFileSync(join(dir, name));
  const json = name => JSON.parse(read(name + '.json'));
  const protocol = json('protocol');
  const repo = join(study, id);
  const spec = json('spec');
  const { base, head, fixed, path, specHash, object } = protocol;
  assert.equal(fingerprint(read('spec.json')), specHash);
  assert.equal(git(repo, 'diff', '--name-only', base, head).trim(), path);
  assert.equal(git(repo, 'diff', '--name-only', base, fixed), '');
  assert.equal(git(repo, 'rev-parse', head + ':' + path).trim(), object);
  const code = read('GeneratedRegressionTest.java').toString();
  const draft = plans.read(json('draft').planId);
  const reuse = plans.read(json('reuse').planId);
  const selected = plans.read(reuse.reuse.planId);
  assert.equal(selected.parentPlanId || selected.planId, draft.planId);
  checkTrace(draft, archive);
  const trace = readTrace(draft.traceId, archive);
  assert.deepEqual(recognizeJUnit(draft.profile, trace.replies.at(-1)).plan, draft.plan);
  const requests = traces.filter(t => t.profileHash === trace.profileHash).sort((a, b) => a.time.localeCompare(b.time));
  assert.equal(requests.at(-1).traceId, draft.traceId);
  for (const earlier of requests.slice(0, -1)) {
    assert.equal(earlier.outcome, 'PROVIDER_ERROR');
    assert.equal(earlier.attempts[0].requestHash, trace.attempts[0].requestHash);
    assert.ok(!earlier.attempts[0].replyHash);
  }
  const check = (snapshot, key, before, after) => {
    verifyJUnit(snapshot, junitScope(repo, before, after, spec));
    assert.equal(snapshot.code, code);
    const record = runs.read(json(key).runId);
    assert.equal(record.approvedPlan, snapshot.planId);
    const { result } = record;
    assert.equal(result.codeHash, fingerprint(code));
    const sides = [result.base, result.target];
    assert.deepEqual(sides.map(s => s.sha), [before, after]);
    for (const side of sides) {
      assert.ok(side.stable);
      assert.equal(side.rounds.length, 2);
      assert.deepEqual(side.rounds[0].rows, side.rounds[1].rows);
      for (const round of side.rounds) {
        assert.equal(round.started, snapshot.cases.length);
        assert.deepEqual(round.rows.map(r => r.test).sort(), snapshot.cases.map(c => 'GeneratedRegressionTest#' + c.name + '()').sort());
        assert.ok(round.rows.every(r => ['PASS', 'FAIL'].includes(r.status)));
      }
    }
    return { runId: record.planId, planId: snapshot.planId, at: record.time, sides: sides.map(side => ({
      sha: side.sha, files: side.files, compileMs: side.compileMs, durationMs: side.durationMs,
      testSetHash: side.rounds[0].testSetHash, xmlHashes: side.rounds.map(r => r.xmlHash),
      rows: side.rounds[0].rows
    })) };
  };
  const first = check(selected, 'run', base, head);
  assert.equal(first.runId, reuse.reuse.runId);
  const second = check(reuse, 'replay', head, fixed);
  assert.deepEqual(first.sides[1].rows, second.sides[0].rows);
  const data = { protocol, protocolHash: fingerprint(read('protocol.json')), spec, requests,
    model: trace.model, proposal: JSON.parse(trace.replies.at(-1)), codeHash: fingerprint(code),
    branches: { evaluated: draft.branches.decisions.length, skipped: draft.branches.skipped.length,
      prior: draft.branches.prior, projected: draft.branches.projected, added: selected.cases.length - draft.cases.length },
    first, second };
  const dest = join(root, 'fixtures/junit-study', id);
  if (process.argv[2] === '--publish-local') {
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, 'evidence.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
    writeFileSync(join(dest, 'GeneratedRegressionTest.java'), code, { flag: 'wx' });
  }
  assert.deepEqual(JSON.parse(readFileSync(join(dest, 'evidence.json'))), data);
  assert.equal(readFileSync(join(dest, 'GeneratedRegressionTest.java'), 'utf8').replaceAll('\r\n', '\n'), code);
  console.log(id, { attempts: requests.length, tokens: trace.usage.total_tokens,
    failed: [...first.sides, ...second.sides].map(s => s.rows.filter(r => r.status === 'FAIL').length) });
}
