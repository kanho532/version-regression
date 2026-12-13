import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export function readReplay() {
  const data = JSON.parse(readFileSync(new URL('../fixtures/commons-lang/lang-1852.json', import.meta.url)));
  data.matrix = JSON.parse(readFileSync(new URL('../fixtures/commons-lang/lang-1852-matrix.json', import.meta.url)));
  return verifyReplay(data);
}

export function verifyReplay(data) {
  assert.equal(data.issue, 'LANG-1852');
  assert.equal(data.suite, 'org.apache.commons.lang3.builder.DiffBuilderTest');
  for (const row of data.methods) {
    for (const key of ['added', 'selected', 'failed', 'file']) assert.equal(typeof row[key], 'boolean');
  }
  const { methods, suite, runs } = data;
  assert.equal(methods.length, 45);
  assert.equal(new Set(methods.map(m => m.method)).size, 45);
  assert.equal(methods.filter(m => m.added).length, 6);
  assert.equal(methods.filter(m => m.failed).length, 6);
  assert.ok(methods.every(m => m.failed === m.added && (!m.failed || m.selected)));
  assert.ok(methods.every(m => m.file === m.selected));
  assert.equal(methods.filter(m => m.selected).length, 18);
  assert.deepEqual(runs.map(r => r.sha), [
    '5cf3a0b6aa247ade624a5df0735b3b0f40c5d661', '58a253f05815a7420f434d210e5148274fe97e94'
  ]);
  const id = m => '[engine:junit-jupiter]/[class:' + suite + ']/[method:' + m.method + '()]';
  const hash = createHash('sha256').update(JSON.stringify(methods.map(id).sort())).digest('hex');
  for (const [index, run] of runs.entries()) {
    assert.equal(run.testSetHash, hash);
    assert.equal(run.started, methods.length);
    assert.equal(run.failed, run.failedIds.length);
    assert.deepEqual(run.failedIds, index ? [] : methods.filter(m => m.failed).map(id).sort());
  }
  for (const strategy of ['full', 'file', 'dual3']) {
    const selection = methods.filter(m => strategy === 'full' || (strategy === 'file' ? m.file : m.selected));
    const hits = selection.filter(m => m.failed).length;
    assert.deepEqual(data.metrics.find(m => m.strategy === strategy), {
      strategy, selected: selection.length, hits, recall: hits / runs[0].failed,
      precision: hits / selection.length, reduction: (methods.length - selection.length) / methods.length
    });
  }
  const { matrix } = data;
  assert.deepEqual(matrix.map(pair => pair.testSha), runs.map(run => run.sha));
  assert.deepEqual(matrix.map(pair => pair.sourceHash), [
    '83467acc7adb733c23632337ff2cbb9f5136f708444ea80bde0ac2dcf52fc082',
    '24bae838f9bbf17fde7c16bef599732162305a0da4610aaed34e62b9eab74749'
  ]);
  const oldIds = methods.filter(m => !m.added).map(id).sort();
  const oldHash = createHash('sha256').update(JSON.stringify(oldIds)).digest('hex');
  assert.deepEqual(matrix[0].runs, runs.map(({ sha }) => ({
    sha, started: oldIds.length, failed: 0, failedIds: [], testSetHash: oldHash
  })));
  assert.deepEqual(matrix[1].runs, runs);
  return data;
}
