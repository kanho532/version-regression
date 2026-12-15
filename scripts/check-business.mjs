import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { root } from './runtime.mjs';
import { auditStudy } from './business-score.mjs';
import { design, digest } from './business-design.mjs';

const folder = join(root, 'fixtures/business-study');
const load = name => JSON.parse(readFileSync(join(folder, name + '.json'), 'utf8'));
const score = auditStudy(join(folder, 'evidence'), folder);
assert.deepEqual(score, load('summary'));
assert.equal(score.batch, '1a959c0683d4dbd8b70a5842568dd1b990fd7d294ed431918e64cd9b49403b0e');
assert.equal(score.comparisons, 102);
assert.equal(score.observations, 285);
assert.deepEqual(score.grid.detected, ['P1', 'P2', 'M1', 'M3']);
assert.deepEqual(score.model.detected, ['P1', 'M1', 'M3']);
assert.deepEqual(score.combined.detected, score.grid.detected);
assert.deepEqual(score.combined.weakOracle, ['P3']);
assert.deepEqual(score.combined.noTrigger, ['M2']);
assert.equal(score.models.parking.usage.total_tokens + score.models.museum.usage.total_tokens, 6995);
for (const arm of ['grid', 'model', 'combined']) {
  assert.equal(score[arm].inputs, score[arm].healthy);
  assert.equal(score[arm].falseAlarms + score[arm].uncertain, 0);
}
// Exercise the model allowlist in memory without changing any frozen evidence.
const sample = load('parking');
sample.trace.model = 'deepseek-flash';
sample.result.traceId = digest(sample.trace);
assert.throws(() => design(sample));
sample.result.model = sample.trace.model;
assert.doesNotThrow(() => design(sample));
sample.result.model = sample.trace.model = 'unsupported';
sample.result.traceId = digest(sample.trace);
assert.throws(() => design(sample));
const altered = load('parking');
altered.result.plan.cases[0].input.hour = 8;
assert.throws(() => design(altered));
const broken = load('museum');
broken.trace.replies[0] = '{}';
assert.throws(() => design(broken));
if (process.argv[2]) {
  const replay = auditStudy(process.argv[2], folder);
  const { executionMs: originalTime, ...a } = score;
  const { executionMs: replayTime, ...b } = replay;
  assert.deepEqual(a, b);
  console.log('Verified rerun, original and replay execution times (ms):', originalTime, replayTime);
}
console.log('Verified 2 real plans, 6 Git pairs, 102 comparisons, 285 observations including repeat checks, and image digests.');
