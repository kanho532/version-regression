import { explainRun } from './queries.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createFixture } from './create-fixture.mjs';
import { git, analyze, writeJson } from './runtime.mjs';
import { analyzeVersions, draftPlan } from './analysis-service.mjs';
import { PlanStore } from './plans.mjs';
import { executeMaven } from './maven-plan.mjs';

const repo = createFixture();
const commit = title => {
  git(repo, 'add', 'src');
  git(repo, 'commit', '-m', title);
  return git(repo, 'rev-parse', 'HEAD').trim();
};
const src = join(repo, 'src/main/java/demo/order');
const resource = 'src/main/resources/demo/order/stock.txt';
mkdirSync(join(repo, 'src/main/resources/demo/order'), { recursive: true });
writeFileSync(join(src, 'InventoryService.java'), [
  'package demo.order;',
  'public class InventoryService { public int stock(){ return new StockReader().read(); } }',
  'class StockReader { static final String STEM = "stock"; int read(){',
  '  final String file = STEM + ("." + "txt");',
  '  try(var input = StockReader.class.getResourceAsStream(file)) {',
  '    return Integer.parseInt(new String(input.readAllBytes()).trim());',
  '  } catch(java.io.IOException e){ throw new IllegalStateException(e); }',
  '} }'
].join('\n'));
writeFileSync(join(repo, resource), '12');
const base = commit('Read inventory from the package resource');
writeFileSync(join(repo, resource), '11');
const target = commit('Introduce a stock configuration regression');
const report = analyze(repo, base, target);
assert.deepEqual(report.changes, []);
assert.deepEqual(report.recommendations.map(r => r.caseId), ['TC-STOCK', 'TC-ROUND']);
assert.ok(report.recommendations[1].reasons.some(reason => reason.distance === 2));
assert.ok(report.recommendations[0].reasons.some(reason => reason.distance === 1));
assert.deepEqual(report.resourceChanges.map(r => [r.side, r.type, r.resource, r.line]), [
  ['BASE', 'demo.order.StockReader', resource, 5], ['TARGET', 'demo.order.StockReader', resource, 5]
]);
assert.deepEqual(report.diagnostics.outsideJavaScope, []);
process.env.REGRESSION_PROJECTS = join(repo, 'registry.json');
writeJson(process.env.REGRESSION_PROJECTS, [{ id: 'order', repo, catalog: 'fixtures/catalog.json' }]);
const analysis = await analyzeVersions({ projectId: 'order', base, target });
assert.deepEqual(analysis.resourceChanges, report.resourceChanges);
const plan = new PlanStore().confirm(draftPlan(analysis).planId);
const rows = [
  { caseId: 'TC-STOCK', revision: 1, test: 'demo.order.CheckoutTest#availableStock' },
  { caseId: 'TC-ROUND', revision: 1, test: 'demo.order.CheckoutTest#roundsAfterSum' }
];
const before = await executeMaven(plan.planId, rows, base, { baseline: true });
assert.deepEqual(before.verdicts, ['PASS', 'PASS']);
const after = await executeMaven(plan.planId, rows, target);
assert.equal(after.counts.FAIL, 1);
assert.equal(after.counts.PASS, 1);
const cases = explainRun(after).cases;
assert.match(cases.find(c => c.caseId === 'TC-STOCK').error, /expected: <12> but was: <11>/);
assert.equal(cases.find(c => c.caseId === 'TC-ROUND').status, 'PASS');
console.log('Verified resource-only regression, two baseline passes and one target failure.', after.runId);
