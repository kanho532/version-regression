import assert from 'node:assert/strict';
import { history } from './history.mjs';
import { explainRun } from './queries.mjs';
import { renderReport } from './report.mjs';

const marker = '</section><img src=x onerror="bad()"> &';
const sample = {
  status: 'FAIL', runId: 'sample/target', planId: 'sample', dataset: 'surefire',
  role: 'TARGET', source: { versionSource: 'LOCAL_MAVEN' },
  recordedAt: '2026-01-01', baseSha: 'a'.repeat(40), targetSha: 'b'.repeat(40), sha: 'b'.repeat(40),
  counts: { PASS: 0, FAIL: 1, ERROR: 0, SKIPPED: 0, MISSING: 0 },
  unmatched: [], methodChanges: [], cases: [{
    caseId: 'TEST', title: marker, revision: 1, status: 'FAIL', selected: true, recommended: false,
    adjustmentReason: '舍入回归', baselineComparison: { outcome: 'NEW_FAILURE' },
    coverage: { hit: 2, total: 3, partial: 1, changes: [{ path: 'Missing.java', reported: false }] },
    diagnostics: [], assertions: [{ field: '金额', expected: '0.09', actual: '0.10' }],
    reasons: [], evidence: [{ kind: 'trace', available: false, path: 'PRIVATE_PATH' }]
  }]
};
const html = renderReport(sample);
for (const value of ['&lt;img', '&quot;', '&amp;', '舍入回归', '0.09', '0.10', '2/3 行', 'NEW_FAILURE',
  'trace（不可用）', 'Missing.java', '本机 Maven']) assert.ok(html.includes(value), value);
assert.doesNotMatch(html, /<img|<script|PRIVATE_PATH|undefined/);
sample.source = {};
assert.match(renderReport(sample), /提交由导入者声明/);
const archive = history();
let count = 0;
for (const report of archive.reports) {
  if (report.status === 'LEGACY') continue;
  const result = renderReport(explainRun({ runId: report.runId }, archive));
  assert.ok(result.includes(report.runId) && result.includes(report.planId));
  count++;
}
console.log('Verified escaping, provenance, coverage and offline rendering of', count, 'archived runs.');
