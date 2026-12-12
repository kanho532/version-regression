import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createFixture } from './create-fixture.mjs';
import { experiment } from './experiment.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const catalog = read('fixtures/catalog.json');
const samples = read('fixtures/samples.json');
for (const relevant of [['unknown'], ['TC-ROUND', 'TC-ROUND']]) {
  assert.throws(() => experiment('', catalog, [{ ...samples[0], relevant }]), /Invalid sample/);
}
const dir = experiment(createFixture(), catalog, samples);
const results = read(join(dir, 'results.json'));
assert.equal(results.length, 4);
for (const [index, sample] of results.entries()) {
  const rows = Object.fromEntries(sample.rows.map(r => [r.strategy, r]));
  const analysis = read(join(dir, `analysis-${index + 1}.json`));
  assert.equal(sample.warnings, Object.values(analysis.diagnostics).flat().length);
  assert.ok(!analysis.diagnostics.target.some(d => d.startsWith("Parse failed")));
  assert.equal(rows.full.reduction, 0);
  assert.equal(rows.full.precision, index === 3 ? 0 : 2 / 3);
  if (index === 3) {
    assert.equal(rows.dual3.recall, null);
    assert.equal(rows.dual3.precision, null);
    assert.equal(rows.dual3.reduction, 1);
    continue;
  }
  if (index < 2) {
    assert.deepEqual(rows.file.selected, []);
    assert.deepEqual(rows.direct.selected, []);
    assert.deepEqual(rows.dual1.missed, ['TC-ROUND']);
    assert.equal(rows.dual1.recall, 0.5);
  }
  for (const r of [rows.target3, rows.dual2, rows.dual3]) {
    assert.equal(r.recall, 1);
    assert.equal(r.precision, 1);
    assert.equal(r.reduction, 1 / 3);
  }
}
assert.equal(readFileSync(join(dir, 'metrics.csv'), 'utf8').trim().split('\n').length, 29);
console.log('Verified 28 strategy comparisons in', dir);
