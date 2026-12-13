import assert from 'node:assert/strict';
import { subjects, uniform, oracle, profile, manifest, budget } from './scalar-protocol.mjs';
import { modelInput } from './contract-planner.mjs';

assert.equal(oracle(subjects.numbers, 0), '1');
assert.equal(oracle(subjects.numbers, 20), '2432902008176640000');
assert.throws(() => oracle(subjects.numbers, 21));
assert.equal(oracle(subjects.calendar, 1900), 'false');
assert.equal(oracle(subjects.calendar, 2000), 'true');
assert.equal(oracle(subjects.calendar, 2024), 'true');
for (const subject of Object.values(subjects)) {
  const inputs = uniform(subject);
  assert.equal(inputs.length, budget);
  assert.equal(new Set(inputs).size, budget);
  assert.equal(inputs[0], subject.min);
  assert.equal(inputs.at(-1), subject.max);
  const payload = JSON.stringify(modelInput(profile(subject)));
  assert.doesNotMatch(payload, /org\.|\.java|fault|expected|sha|\breturn\b/);
  const plan = { objective: '固定预算对照', cases: inputs.map((value, i) => ({
    id: 'TC-' + i, title: '对照 ' + i, priority: 'P1', kind: 'normal', risk: '规则校验', operation: 0, input: { value }
  })) };
  assert.equal(manifest(subject, plan).length, budget);
  plan.cases.pop();
  assert.throws(() => manifest(subject, plan), /8 个不同输入/);
}
console.log('Verified independent scalar oracles, equal budgets and payload scope without executing holdout code.');
