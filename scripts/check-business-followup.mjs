import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { root } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { assemble, folder, pinned, ticketRules } from './business-protocol.mjs';
import { httpPair, runPair } from './http-pair.mjs';
import { modelInput } from './contract-planner.mjs';
import { freezeContract, reviewContract } from './contract-review.mjs';
import { pageRevision, pageProfile } from './page-profile.mjs';
import { pageManifest, runPagePair } from './page-runner.mjs';
import { combinePlan, supplement } from './input-coverage.mjs';
import { createArchive } from './ai-archive.mjs';

const first = key => JSON.parse(readFileSync(join(root, 'fixtures/business-study', key + '.json'), 'utf8')).result;
const rule = { id: 'RESERVATIONS-1', path: '/parking/availability', field: 'freeSpaces',
  constant: 110, coefficients: { hour: -2 } };
const parking = assemble('parking');
const museum = assemble('museum');
const archive = mkdtempSync(join(folder, 'followup-'));
const save = (type, data) => new PlanStore(join(archive, type)).save(data);
const publish = (kind, planId, result) => {
  const { planId: runId } = save(kind + '-runs', { result, approvedPlan: planId,
    time: new Date().toISOString(), trustedCode: true });
  const record = createArchive(archive).detail({ kind, planId, runId });
  assert.deepEqual(record.run.warnings, []);
  return record.run.rows.filter(row => row.change === 'NEW_FAILURE');
};
try {
  assert.deepEqual(parking.versions, pinned.parking);
  assert.deepEqual(museum.versions, pinned.museum);
  const exact = join(archive, 'exact.json');
  const args = { repo: parking.repo, entry: 'parking.mjs', exact, base: pinned.parking.base, target: pinned.parking.P3 };
  const rules = list => writeFileSync(exact, JSON.stringify({ rules: list }));
  for (const invalid of [[rule, rule], [{ ...rule, field: 'unknown' }], [{ ...rule, constant: 200 }],
    [{ ...rule, coefficients: { other: 1 } }], [{ ...rule, script: 'ignored' }]]) {
    rules(invalid);
    assert.throws(() => httpPair(args));
  }
  rules([rule]);
  const pair = httpPair(args);
  const original = first('parking');
  assert.deepEqual(modelInput(pair.profile), modelInput(original.profile));
  assert.doesNotMatch(JSON.stringify(modelInput(pair.profile)), /RESERVATIONS|constant|coefficients/);
  const snapshot = save('contract-plans', freezeContract({ version: 1, source: 'CANDIDATE', profile: pair.profile,
    plan: original.plan, modelTrace: original.traceId }));
  rules([{ ...rule, constant: 111 }]);
  await assert.rejects(runPair(snapshot, httpPair(args), { approve: snapshot.planId, trustCode: true }), /变化/);
  rules([rule]);
  const review = reviewContract(snapshot, pair.profile);
  assert.equal(review.cases.find(c => c.input.hour === 23).oracle.exact[0].expected, 64);
  const run = await runPair(snapshot, pair, { approve: snapshot.planId, trustCode: true });
  const failures = publish('contract', snapshot.planId, run);
  assert.equal(failures.length, 1);
  const p3 = failures[0];
  assert.deepEqual([p3.base, p3.baseRepeat, p3.target, p3.repeat].map(s => s.checks.at(-1).observed), [64, 64, 65, 65]);
  assert.equal(p3.target.checks.at(-2).pass, true);
  assert.equal(p3.target.checks.at(-1).pass, false);
  console.log('P3 detected with exact rule, schema alone still passes. 64 / 64 / 65 / 65.');
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  try {
    const versions = [pinned.museum.base, pinned.museum.M2].map(sha => pageRevision(museum.repo, sha, 'tickets.html'));
    const profile = await pageProfile(browser, versions, ticketRules);
    const freeze = draft => save('page-plans', { ...draft, manifest: pageManifest(draft, profile) });
    const model = first('museum');
    const initial = freeze({ version: 1, source: 'CANDIDATE', plan: model.plan, modelTrace: model.traceId, profile });
    const singles = freeze(supplement(initial));
    const pairs = freeze(combinePlan(singles));
    assert.equal(pairs.parentPlanId, singles.planId);
    assert.deepEqual(pairs.manifest.slice(0, singles.manifest.length), singles.manifest);
    assert.equal(pairs.manifest.length, 24);
    assert.throws(() => combinePlan(pairs), /已满/);
    assert.throws(() => combinePlan({ ...initial, reuse: {} }), /不支持/);
    const match = pairs.manifest.find(c => c.input.adult === 3 && c.input.child === 0);
    assert.equal(match.oracle.expected, '150');
    assert.match(match.id, /^TC-PAIR-/);
    const result = await runPagePair(browser, versions, profile, pairs, join(archive, 'page-evidence'));
    const missed = publish('page', pairs.planId, result);
    assert.equal(missed.length, 1);
    assert.equal(missed[0].id, match.id);
    const { base, target, repeat } = missed[0];
    assert.deepEqual([base.actual, target.actual, repeat.actual], ['150', '0', '0']);
    assert.ok(result.results.every(r => r.id === match.id || r.change === 'STILL_PASSING'));
    console.log('M2 detected with a supplemental pair. 150 / 0 / 0. Historical holdout scores unchanged.');
  } finally {
    await browser.close();
  }
  console.log('Local evidence:', archive);
} finally {
  parking.close();
  museum.close();
}
