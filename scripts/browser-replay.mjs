import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export function browserReplay(data = JSON.parse(readFileSync(
  new URL('../fixtures/browser-replay.json', import.meta.url), 'utf8'))) {
  assert.match(data.browser, /^\d+(\.\d+)+$/);
  assert.deepEqual(data.runs.map(run => run.label), ['baseline', 'defect-first', 'defect-repeat', 'fixed']);
  for (const run of data.runs) {
    assert.deepEqual(run.path, ['demo.order.CheckoutServer', 'demo.order.CheckoutService', 'demo.order.DiscountPolicy']);
    const actual = run.label.startsWith('defect-') ? 10 : 9;
    const expectedCase = (caseId, expected, cents) => ({
      caseId, status: cents === expected ? 'PASS' : 'FAIL',
      assertions: [
        { field: 'uiTotal', expected: (expected / 100).toFixed(2), actual: (cents / 100).toFixed(2) },
        { field: 'apiTotalCents', expected, actual: cents }
      ]
    });
    assert.deepEqual(run.cases, [expectedCase('TC-ROUND', 9, actual), expectedCase('TC-NORMAL', 180, 180)]);
  }
  return { browser: data.browser, runs: data.runs.map(({ label, cases, path }) => ({ label, cases, path })) };
}

export function inspectBrowserReplay({ caseId }) {
  const { browser, runs } = browserReplay();
  const cases = runs[0].cases.filter(item => !caseId || item.caseId === caseId).map(item => {
    let previous;
    const stages = runs.map(run => {
      const { status, assertions } = run.cases.find(entry => entry.caseId === item.caseId);
      const transition = previous == null ? 'BASELINE'
        : status === 'FAIL' ? (previous === 'FAIL' ? 'STILL_FAILING' : 'NEW_FAILURE')
          : (previous === 'FAIL' ? 'FIXED' : 'STILL_PASSING');
      previous = status;
      const api = assertions.find(entry => entry.field === 'apiTotalCents');
      return { label: run.label, status, transition, assertions, deltaCents: api.actual - api.expected,
        ...(item.caseId === 'TC-ROUND' ? { path: run.path } : {}) };
    });
    return { caseId: item.caseId, stages };
  });
  return { source: 'REFERENCE', injectedDefect: true, browser, cases };
}
