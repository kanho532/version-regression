import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './runtime.mjs';
import { budget, checkedInputs, digest, manifest, oracle, subjects, uniform } from './scalar-protocol.mjs';
import { modelInput } from './contract-planner.mjs';
import { profile } from './scalar-protocol.mjs';

export const fixture = join(root, 'fixtures', 'scalar-study');
export const junitHash = '329bd10288875a74d04c9ca6b7c9889c265ddf87b21a9ea42a7f7392f391472a';
const frozen = {
  numbers: '2a9c7dd857725c3cfaf3d5fda540a4b52bfc77bf4d6940a38d67afc833e9cc1e',
  calendar: 'afc23e1b2d8730785c4a3a59d09b135f7e66b91f474cf43dcab920372280e983'
};
export const read = file => JSON.parse(readFileSync(join(fixture, file + '.json'), 'utf8'));
export const testId = name => '[engine:junit-jupiter]/[class:ScalarSuite]/[method:' + name + '()]';
export const arms = ['grid', 'model'];

export function suite(key) {
  const subject = subjects[key];
  const record = read(key);
  assert.equal(digest(record), frozen[key]);
  assert.equal(record.sha, subject.sha);
  assert.deepEqual(record.inventory.query, modelInput(profile(subject)));
  assert.deepEqual(record.inventory.uniform, uniform(subject));
  assert.deepEqual(record.manifest, manifest(subject, record.plan));
  assert.equal(record.attempts.at(-1).accepted, true);
  const inputs = { grid: uniform(subject), model: checkedInputs(subject, record.plan) };
  const cases = arms.flatMap(arm => inputs[arm].map((value, i) => ({
    name: arm + i, arm, value, expected: oracle(subject, value)
  })));
  return { cases, record, subject };
}

export function checkRound(cases, round) {
  const { actual, failedIds, started, failed, testSetHash, xmlHash, exit } = round;
  assert.match(xmlHash, /^[0-9a-f]{64}$/);
  assert.equal(started, 2 * budget);
  assert.equal(testSetHash, digest(cases.map(c => testId(c.name)).sort()));
  assert.deepEqual(Object.keys(actual).sort(), cases.map(c => c.name).sort());
  for (const { name, expected } of cases) {
    const pattern = /^\d+$/.test(expected) ? /^-?\d+$/ : /^(true|false)$/;
    if (!/^THREW_[A-Za-z0-9]+Exception$/.test(actual[name])) assert.match(actual[name], pattern);
  }
  const mismatches = cases.filter(c => actual[c.name] !== c.expected).map(c => testId(c.name)).sort();
  assert.deepEqual(failedIds, mismatches);
  assert.equal(failed, mismatches.length);
  assert.equal(exit, Number(failed > 0));
}

// Only count a repeatable violation on a twice-confirmed healthy input.
export function score(study) {
  assert.equal(study.junitHash, junitHash);
  assert.deepEqual(Object.keys(study.projects).sort(), Object.keys(subjects).sort());
  const summary = { existingCatalog: 'UNEXECUTED', tokens: 0, generationMs: 0, executions: 0 };
  for (const arm of arms) summary[arm] = { detected: [], missed: [], healthy: 0, review: [] };
  for (const key of Object.keys(subjects)) {
    const { subject, record, cases } = suite(key);
    const { planHash, versions, tests } = study.projects[key];
    assert.equal(planHash, digest(record));
    assert.deepEqual(tests, cases);
    summary.tokens += record.usage.total_tokens;
    summary.generationMs += record.generationMs;
    const faults = subject.faults.map(([id]) => id);
    assert.deepEqual(Object.keys(versions).sort(), ['base', ...faults].sort());
    assert.equal(new Set(Object.values(versions).map(v => v.sourceHash)).size, faults.length + 1);
    const reports = new Set();
    for (const { sourceHash, rounds } of Object.values(versions)) {
      assert.match(sourceHash, /^[0-9a-f]{64}$/);
      assert.equal(rounds.length, 2);
      for (const round of rounds) {
        checkRound(cases, round);
        assert.ok(!reports.has(round.xmlHash), '不能重复使用同一份报告');
        reports.add(round.xmlHash);
        summary.executions += round.started;
      }
    }
    for (const arm of arms) {
      const eligible = [];
      for (const c of cases.filter(c => c.arm === arm)) {
        if (versions.base.rounds.every(r => r.actual[c.name] === c.expected)) eligible.push(c);
        else summary[arm].review.push([key, c.value]);
      }
      summary[arm].healthy += eligible.length;
      for (const id of faults) {
        const [a, b] = versions[id].rounds;
        const hit = eligible.some(c => a.actual[c.name] === b.actual[c.name] && a.actual[c.name] !== c.expected);
        summary[arm][hit ? 'detected' : 'missed'].push(id);
      }
    }
  }
  return summary;
}
