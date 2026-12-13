import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { evaluate } from './experiment.mjs';

export function summarize(report, cases, runs, suite) {
  assert.deepEqual(runs.map(r => r.sha), [report.baseSha, report.targetSha]);
  const previous = new Set(report.baseTests.methods.map(m => m.test));
  const selected = new Set(report.recommendations.map(r => r.caseId));
  const file = new Set(report.fileBaseline);
  const methods = cases.map(c => {
    const method = c.junit.slice(suite.length + 1);
    assert.equal(c.junit, suite + '#' + method);
    const id = '[engine:junit-jupiter]/[class:' + suite + ']/[method:' + method + '()]';
    return { method, added: !previous.has(c.junit), selected: selected.has(c.id), file: file.has(c.id),
      failed: runs[0].failedIds.includes(id), id };
  });
  const hash = createHash('sha256').update(JSON.stringify(methods.map(m => m.id).sort())).digest('hex');
  for (const run of runs) {
    assert.equal(run.testSetHash, hash);
    assert.equal(run.started, methods.length);
  }
  assert.equal(runs[1].failed, 0);
  const ids = cases.map(c => c.id);
  const relevant = ids.filter((_, i) => methods[i].failed);
  assert.equal(relevant.length, runs[0].failed);
  const metrics = evaluate(report, ids, relevant).map(({ strategy, selected, hits, recall, precision, reduction }) =>
    ({ strategy, selected: selected.length, hits, recall, precision, reduction }));
  return { issue: 'LANG-1852', suite, runs, metrics, methods: methods.map(({ id, ...row }) => row)
    .sort((a, b) => a.method < b.method ? -1 : a.method > b.method ? 1 : 0) };
}
