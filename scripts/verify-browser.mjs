import { browserReplay } from './browser-replay.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { chromium } from 'playwright';
import { createFixture } from './create-fixture.mjs';
import { analyze, root, writeJson } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { runVersion } from './order-runner.mjs';
import { explainRun } from './queries.mjs';

const store = new PlanStore();
const catalog = JSON.parse(readFileSync(join(root, 'fixtures/catalog.json'), 'utf8'));
const repo = createFixture();
const draft = store.draft(analyze(repo, 'baseline', 'defect'), catalog);
const plan = store.confirm(draft.planId);
assert.deepEqual(store.execution(plan.planId, plan.analysis.targetSha).map(({ caseId }) => caseId).sort(), ['TC-NORMAL', 'TC-ROUND']);
const runRoot = join(root, '.local', 'runs');
mkdirSync(runRoot, { recursive: true });
const output = mkdtempSync(join(runRoot, 'checkout-'));
writeJson(join(output, 'plan.json'), plan);
console.log('Evidence: ' + output);

const channel = process.env.PLAYWRIGHT_CHANNEL;
const browser = await chromium.launch(channel ? { channel } : {});
try {
  const runs = [];
  const stages = [
    ['baseline', 'baseline', 'PASS', '0.09', 9],
    ['defect-first', 'defect', 'FAIL', '0.10', 10],
    ['defect-repeat', 'defect', 'FAIL', '0.10', 10],
    ['fixed', 'fixed', 'PASS', '0.09', 9],
  ];
  for (const [label, ref, status, ui, cents] of stages) {
    const result = await runVersion(browser, repo, label, ref, plan, output);
    const round = result.results.find(({ caseId }) => caseId === 'TC-ROUND');
    const normal = result.results.find(({ caseId }) => caseId === 'TC-NORMAL');
    console.log(label + ': ' + round.status + ', UI=' + round.uiTotal + ', API=' + round.apiTotalCents);
    assert.deepEqual([round.status, round.uiTotal, round.apiTotalCents], [status, ui, cents]);
    assert.equal(normal?.status, 'PASS', JSON.stringify(normal));
    for (const item of [round, normal]) {
      assert.equal(item.stacks.length, 1);
      assert.deepEqual(item.stacks[0].map(frame => frame.signature),
        ['orders(HttpExchange)', 'place(BigDecimal, int)', 'total(BigDecimal, int)']);
    }
    runs.push({ label, cases: [round, normal].map(({ caseId, status, assertions }) =>
      ({ caseId, status, assertions })), path: round.stacks[0].map(frame => frame.type) });
    const evidence = explainRun({ runId: basename(output) + '/' + label, caseId: 'TC-ROUND' }).cases[0];
    assert.deepEqual(evidence.observedPaths.map(r => r.side),
      label === 'fixed' ? [] : [label === 'baseline' ? 'BASE' : 'TARGET']);
  }
  const reviewed = store.confirm(draft.planId, [
    { caseId: 'TC-NORMAL', selected: false, reason: 'Already checked in the control run' },
    { caseId: 'TC-STOCK', selected: true, reason: 'Review inventory alongside checkout' },
  ]);
  const reviewedRun = await runVersion(browser, repo, 'reviewed', reviewed.analysis.targetSha, reviewed, output);
  assert.equal(reviewedRun.planId, reviewed.planId);
  const stock = reviewedRun.results.find(item => item.caseId === 'TC-STOCK');
  assert.equal(stock.stacks.length, 1);
  assert.equal(stock.stacks[0].at(-1).signature, 'stock()');
  assert.ok(!stock.stacks[0].some(f => f.type.endsWith('DiscountPolicy')));
  assert.deepEqual(reviewedRun.results.map(item => [item.caseId, item.status]),
    [['TC-ROUND', 'FAIL'], ['TC-STOCK', 'PASS']]);
  if (process.argv.includes('--snapshot')) {
    writeJson(join(root, 'fixtures/browser-replay.json'), browserReplay({ browser: browser.version(), runs }));
  }
  console.log('Reviewed selection executed: TC-ROUND and TC-STOCK');
} finally {
  await browser.close();
}
