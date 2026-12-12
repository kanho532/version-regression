import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createFixture } from './create-fixture.mjs';
import { analyze, root, writeJson } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { runVersion } from './order-runner.mjs';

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
  }
  const reviewed = store.confirm(draft.planId, [
    { caseId: 'TC-NORMAL', selected: false, reason: 'Already checked in the control run' },
    { caseId: 'TC-STOCK', selected: true, reason: 'Review inventory alongside checkout' },
  ]);
  const reviewedRun = await runVersion(browser, repo, 'reviewed', reviewed.analysis.targetSha, reviewed, output);
  assert.equal(reviewedRun.planId, reviewed.planId);
  assert.deepEqual(reviewedRun.results.map(item => [item.caseId, item.status]),
    [['TC-ROUND', 'FAIL'], ['TC-STOCK', 'PASS']]);
  console.log('Reviewed selection executed: TC-ROUND and TC-STOCK');
} finally {
  await browser.close();
}
