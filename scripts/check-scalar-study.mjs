import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { read, score, testId } from './scalar-evidence.mjs';
import { jupiterEvidence } from './jupiter-evidence.mjs';
import { fingerprint } from './plan-format.mjs';

const results = read('results');
assert.deepEqual(score(results), results.summary);
assert.equal(results.summary.executions, 256);
assert.equal(results.summary.tokens, 5598);
assert.deepEqual(results.summary.model.missed, ['C3']);
assert.deepEqual(results.summary.grid.missed, []);
assert.equal(results.summary.model.healthy, 16);
assert.equal(results.summary.grid.healthy, 16);
const grid = results.projects.calendar.tests.find(c => c.arm === 'grid' && c.value === 2050);
assert.equal(grid.expected, 'false');
const modify = change => {
  const copy = structuredClone(results);
  change(copy.projects.calendar);
  return copy;
};
for (const change of [
  p => p.versions.C1.rounds.pop(),
  p => p.versions.C1.rounds[0].failedIds.pop(),
  p => delete p.versions.C3.rounds[0].actual[grid.name],
  p => p.versions.C2.rounds[0].actual.model0 = 'invalid',
  p => p.versions.C1.rounds[1] = p.versions.C1.rounds[0],
  p => p.versions.C2.sourceHash = p.versions.base.sourceHash,
  p => p.tests[0].expected = 'unverified',
  p => p.planHash = 'stale'
]) assert.throws(() => score(modify(change)));
const unstable = modify(p => {
  const r = p.versions.C3.rounds[1];
  r.actual[grid.name] = grid.expected;
  Object.assign(r, { exit: 0, failed: 0, failedIds: [] });
});
assert.deepEqual(score(unstable).grid.missed, ['C3']);
const unhealthy = modify(p => {
  const r = p.versions.base.rounds[0];
  r.actual[grid.name] = 'true';
  Object.assign(r, { exit: 1, failed: 1, failedIds: [testId(grid.name)] });
});
assert.deepEqual(score(unhealthy).grid.review, [['calendar', 2050]]);
assert.deepEqual(score(unhealthy).grid.missed, ['C3']);

const dir = process.argv[2];
if (dir) {
  const replay = JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8'));
  assert.deepEqual(score(replay), results.summary);
  for (const [key, project] of Object.entries(replay.projects)) {
    const original = results.projects[key];
    assert.equal(project.templateHash, original.templateHash);
    assert.equal(fingerprint(readFileSync(join(dir, key + '.java'))), project.templateHash);
    for (const [id, version] of Object.entries(project.versions)) {
      assert.equal(version.sourceHash, original.versions[id].sourceHash);
      for (const [i, round] of version.rounds.entries()) {
        const path = join(dir, key + '-' + id + '-' + (i + 1));
        const xml = readFileSync(join(path, 'TEST-junit-jupiter.xml'), 'utf8');
        assert.equal(fingerprint(xml), round.xmlHash);
        const { started, failed, failedIds, testSetHash } = round;
        assert.deepEqual(jupiterEvidence(xml, 'ScalarSuite'), { started, failed, failedIds, testSetHash });
        const log = readFileSync(join(path, 'console.log'), 'utf8');
        const observations = [...log.matchAll(/^OBS:(\w+):([^\r\n]+)$/gm)];
        assert.equal(observations.length, started);
        assert.deepEqual(Object.fromEntries(observations.map(([, name, value]) => [name, value])), round.actual);
        assert.deepEqual(round.actual, original.versions[id].rounds[i].actual);
      }
    }
  }
  console.log('Verified local raw JUnit evidence against published observations.');
}
console.log('Verified frozen plans, 256 observations, failure identities and holdout scores.');
