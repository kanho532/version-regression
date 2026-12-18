import { libraryHash } from './verify-business-v2.mjs';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { git, root } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';
import { PlanStore } from './plans.mjs';
import { readTrace, checkTrace } from './plan-trace.mjs';
import { recognizeJUnit } from './junit-design.mjs';
import { freezeBusiness } from './business-junit-design.mjs';

const study = join(root, '.local/business-junit-v2');
const archive = join(study, 'archive');
const pretty = value => JSON.stringify(value, null, 2) + '\n';
const digest = value => fingerprint(JSON.stringify(value));
const ids = ['spring','math','validator','config','collections'];
const capture = process.argv.includes('--capture');
const original = capture || process.argv.includes('--original');
function collect(id) {
  const repo = join(study, id), dir = join(study, id + '-evidence');
  const plans = new PlanStore(join(archive, 'business-junit-plans'));
  const runs = new PlanStore(join(archive, 'business-junit-runs'));
  const read = file => readFileSync(join(dir, file), 'utf8');
  const get = key => JSON.parse(read(key + '.json'));
  const protocol = get('protocol'), input = get('input');
  const { base, target, fixed, path, object } = protocol;
  assert.equal(git(repo, 'diff', '--name-only', base, target).trim(), path);
  assert.equal(git(repo, 'diff', '--name-only', base, fixed).trim(), '');
  assert.equal(git(repo, 'rev-parse', target + ':' + path).trim(), object);
  const traceId = existsSync(join(dir, 'failure-0.json')) ? get('failure-0').traceId : get('draft').traceId;
  const trace = readTrace(traceId, archive);
  const control = trace.outcome === 'REJECTED';
  const prefix = control ? 'control-' : '';
  const draft = get(prefix + 'draft');
  assert.deepEqual(plans.read(draft.planId), draft);
  if (!control) checkTrace(draft, archive);
  const full = existsSync(join(dir, 'full.json')) ? get('full') : draft;
  assert.deepEqual(plans.read(full.planId), full);
  assert.equal(read('GeneratedRegressionTest.java'), full.code);
  const records = {};
  for (const key of ['raw','run','replay']) {
    if (!existsSync(join(dir, prefix + key + '.json'))) continue;
    const { runId, ...result } = get(prefix + key);
    const saved = runs.read(runId);
    assert.deepEqual(saved.result, result);
    const plan = plans.read(saved.approvedPlan);
    assert.equal(plan.codeHash, result.codeHash);
    assert.equal(plan.code, key === 'raw' ? draft.code : full.code);
    if (key === 'replay') assert.equal(plan.reuse.runId, records.run.runId);
    const sides = [result.base, result.target].map(side => {
      assert.equal(side.rounds.length, 2);
      assert.equal(side.stable, true);
      assert.deepEqual(side.rounds[0].rows, side.rounds[1].rows);
      assert.equal(side.rounds[0].testSetHash, side.rounds[1].testSetHash);
      const { sha, classHash, compileMs, durationMs, coverage, coverageHash } = side;
      return { sha, classHash, compileMs, durationMs, coverage, coverageHash, xmlHashes: side.rounds.map(r => r.xmlHash),
        testSetHash: side.rounds[0].testSetHash, rows: side.rounds[0].rows };
    });
    records[key] = { runId, planId: plan.planId, time: saved.time, sides };
  }
  const external = existsSync(join(dir, 'external.json')) ? get('external') : undefined;
  const compileFailure = existsSync(join(dir, 'compile-check.log')) ?
    { stage: 'javac', diagnosticHash: fingerprint(read('compile-check.log')),
      missingSymbols: [...new Set(read('compile-check.log').match(/DigesterLoader|Digester|FastHashMap|PropertyUtils/g))] } : undefined;
  const { branches } = full;
  const data = { protocolHash: fingerprint(read('protocol.json')), protocol, input, traceId, trace, control,
    ...(control ? { localProposal: { objective: draft.plan.objective, methods: draft.plan.methods.map(({ code, risk }) => ({ code, risk })) } }
      : { proposal: JSON.parse(trace.replies.at(-1)) }),
    profile: full.profile, libraryHash: full.libraryHash, codeHash: full.codeHash, cases: full.cases,
    search: { prior: branches.prior, projected: branches.projected, evaluated: branches.decisions.length,
      skipped: branches.skipped.length, reasons: [...new Set(branches.skipped.map(d => d.reason))], additions: branches.additions },
    records, ...(external && { external }), ...(compileFailure && { compileFailure }) };
  return { data, code: full.code };
}
function verify({ data, code }) {
  const { protocol, input, trace, control, records, external } = data;
  const { base, target, fixed } = protocol;
  assert.equal(fingerprint(pretty(protocol)), data.protocolHash);
  assert.equal(fingerprint(pretty(input)), protocol.inputHash);
  assert.equal(digest(trace), data.traceId);
  assert.equal(trace.provider, 'DEEPSEEK');
  assert.equal(trace.attempts.length, trace.replies.length);
  assert.ok(trace.attempts.length <= 2);
  assert.equal(data.libraryHash, libraryHash);
  const profile = data.profile;
  assert.equal(digest(profile), trace.profileHash);
  assert.deepEqual(profile.versions.map(v => v.sha), [base, target]);
  for (const [i, raw] of trace.replies.entries()) {
    assert.equal(fingerprint(raw), trace.attempts[i].replyHash);
    if (!trace.attempts[i].accepted) assert.throws(() => recognizeJUnit(profile, raw));
  }
  assert.equal(trace.outcome, control ? 'REJECTED' : 'ACCEPTED');
  if (!control) assert.deepEqual(data.proposal, JSON.parse(trace.replies.at(-1)));
  const { plan } = recognizeJUnit(profile, JSON.stringify(control ? data.localProposal : data.proposal));
  if (!control) assert.equal(digest(plan), trace.planHash);
  const empty = { names: [], decisions: [] };
  const draft = { profile, plan, model: control ? undefined : trace.model };
  const bound = freezeBusiness(draft, [empty, empty], false, data.cases.slice(plan.methods.length));
  assert.deepEqual(bound.cases, data.cases);
  assert.equal(bound.code, code);
  assert.equal(fingerprint(code), data.codeHash);
  function checkRows(rows, raw = false) {
    const cases = raw ? data.cases.slice(0, plan.methods.length) : data.cases;
    assert.deepEqual(rows.map(r => r.test).sort(), cases.map(c => 'GeneratedRegressionTest#' + c.name + '()').sort());
    return rows.filter(r => r.status !== 'PASS').length;
  }
  const counts = {};
  for (const [key, { sides }] of Object.entries(records)) {
    assert.deepEqual(sides.map(s => s.sha), key === 'replay' ? [target, fixed] : [base, target]);
    assert.equal(sides[0].testSetHash, sides[1].testSetHash);
    for (const side of sides) assert.equal(side.xmlHashes.length, 2);
    counts[key] = sides.map(s => checkRows(s.rows, key === 'raw'));
  }
  if (records.replay) assert.deepEqual(records.run.sides[1].rows, records.replay.sides[0].rows);
  if (external) {
    assert.equal(external.codeHash, data.codeHash);
    assert.deepEqual(external.records.map(r => r.sha), [base, target, fixed]);
    counts.external = external.records.map(r => {
      assert.deepEqual(r.rounds[0].rows, r.rounds[1].rows);
      return checkRows(r.rounds[0].rows);
    });
  }
  assert.ok(records.run || data.compileFailure);
  console.log(input.projectId, trace.outcome, trace.usage.total_tokens, control ? 'LOCAL CONTROL' : 'MODEL',
    data.cases.length, 'non-passing', counts);
}
for (const id of ids) {
  const dest = join(root, 'fixtures/business-junit', id);
  const local = original ? collect(id) : null;
  if (capture) {
    verify(local);
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, 'evidence.json'), pretty(local.data), { flag: 'wx' });
    writeFileSync(join(dest, 'GeneratedRegressionTest.java'), local.code, { flag: 'wx' });
  }
  const evidence = { data: JSON.parse(readFileSync(join(dest, 'evidence.json'))),
    code: readFileSync(join(dest, 'GeneratedRegressionTest.java'), 'utf8').replaceAll('\r\n','\n') };
  if (local) assert.deepEqual(evidence, local);
  if (!capture) verify(evidence);
}
