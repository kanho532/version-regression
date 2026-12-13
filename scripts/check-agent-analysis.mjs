import assert from 'node:assert/strict';
import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createFixture } from './create-fixture.mjs';
import { git, root, run, writeJson } from './runtime.mjs';

const repo = createFixture();
const catalog = join(repo, 'catalog.json');
const registry = join(repo, 'projects.json');
copyFileSync(join(root, 'fixtures', 'catalog.json'), catalog);
writeJson(registry, [{ id: 'order', repo, catalog }]);
const client = new Client({ name: 'analysis-contract', version: '1.0.0' });
const transport = new StdioClientTransport({
  command: process.execPath, args: [join(root, 'scripts', 'agent.mjs')],
  env: { ...process.env, REGRESSION_PROJECTS: registry },
});
await client.connect(transport);
async function call(name, args) {
  const response = await client.callTool({ name, arguments: args });
  assert.ok(!response.isError, response.content[0].text);
  return response.structuredContent;
}
try {
  assert.deepEqual((await call('list_projects', {})).projectIds, ['order']);
  const request = { projectId: 'order', base: 'baseline', target: 'defect' };
  const rejected = await client.callTool({ name: 'analyze_versions', arguments: { ...request, projectId: 'other' } });
  assert.equal(rejected.isError, true);
  const analysis = await call('analyze_versions', request);
  assert.equal(analysis.targetSha, git(repo, 'rev-parse', 'defect').trim());
  const args = { projectId: 'order', sha: analysis.targetSha };
  const order = await call('class_integration_order', args);
  assert.equal(order.sha, args.sha);
  const delta = await call('compare_class_integration', { projectId: 'order', baseSha: analysis.baseSha, targetSha: args.sha });
  assert.equal(delta.base.sha, analysis.baseSha);
  assert.equal(delta.target.cost, order.cost);
  assert.deepEqual(delta.entered, []);
  assert.equal(order.links.length, order.dependencies);
  assert.deepEqual(delta.addedLinks, []);
  assert.deepEqual(delta.removedLinks, []);
  const names = order.groups.flatMap(g => g.order);
  const policy = names.indexOf('demo.order.DiscountPolicy');
  assert.ok(policy >= 0 && names.indexOf('demo.order.CheckoutService') > policy);
  for (const bad of [{ ...args, sha: 'HEAD' }, { ...args, projectId: 'unknown' }]) {
    assert.equal((await client.callTool({ name: 'class_integration_order', arguments: bad })).isError, true);
  }
  const audit = await call('catalog_junit', { projectId: 'order', sha: analysis.targetSha });
  assert.equal(audit.methods.length, 3);
  assert.deepEqual(audit.methods.find(m => m.test.endsWith('#availableStock')).targets.map(t => t.type),
    ['demo.order.InventoryService']);
  assert.deepEqual(audit.unresolved, []);
  const invalid = await client.callTool({ name: 'catalog_junit', arguments: { projectId: 'other', sha: analysis.targetSha } });
  assert.equal(invalid.isError, true);
  writeFileSync(catalog, '{"cases":[]}');
  const draft = await call('draft_plan', { analysisId: analysis.analysisId });
  assert.equal(draft.status, 'DRAFT');
  assert.deepEqual(draft.items.filter(item => item.selected).map(item => item.caseId).sort(),
    ['TC-NORMAL', 'TC-ROUND']);
  const confirmed = JSON.parse(run(process.execPath, ['scripts/plan-cli.mjs', 'confirm', draft.planId]));
  const tests = await call('discover_junit', { planId: confirmed.planId });
  assert.equal(tests.methods.length, 3);
  assert.equal(tests.cases.length, 2);
  assert.ok(tests.methods.every(item => item.inBaseline && item.line > 0));
  const impact = await call('get_impact', { planId: confirmed.planId });
  assert.equal(impact.status, 'CONFIRMED');
  assert.equal(impact.targetSha, analysis.targetSha);
  assert.deepEqual(impact.items, draft.items);
  const execution = { requestId: 'test-' + analysis.analysisId, planId: confirmed.planId,
    targetSha: analysis.targetSha };
  const denied = await client.callTool({ name: 'run_plan', arguments: execution });
  assert.equal(denied.isError, true);
  if (process.argv.includes('--browser')) {
    writeJson(registry, [{ id: 'order', repo, catalog, orderFixtureCommits: [analysis.targetSha] }]);
    const attempts = await Promise.all([call('run_plan', execution), call('run_plan', execution)]);
    assert.equal(attempts[0].runId, attempts[1].runId);
    const status = await call('get_status', { requestId: execution.requestId });
    assert.equal(status.status, 'FAIL', status.error);
    assert.equal(status.counts.FAIL, 1);
    assert.equal(status.counts.PASS, 1);
    assert.deepEqual(await call('run_plan', execution), status);
    const report = await call('explain_run', { runId: status.runId, caseId: 'TC-ROUND' });
    assert.equal(report.cases[0].assertions[1].actual, 10);
    assert.equal((await call('list_runs', { planId: confirmed.planId })).total, 1);
    console.log('Verified single execution, replay and evidence: ' + status.runId);
  }
  mkdirSync(join(repo, 'libs/core/src/main/java/sample'), { recursive: true });
  writeFileSync(join(repo, 'libs/core/src/main/java/sample/Model.java'), 'package sample; public class Model {}');
  mkdirSync(join(repo, 'libs/core/src/test/java/sample'), { recursive: true });
  writeFileSync(join(repo, 'libs/core/src/test/java/sample/ModelTest.java'),
    'package sample; class ModelTest { @org.junit.jupiter.api.Test void create(){ new Model(); } }');
  git(repo, 'add', 'libs');
  const source = 'src/main/java/demo/order/Loop.java';
  writeFileSync(join(repo, source), 'package demo.order; class A { B b; } class B { C c; } class C { A a; }');
  git(repo, 'add', source);
  git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'Add dependency loop');
  const loop = await call('class_integration_order', { projectId: 'order', sha: git(repo, 'rev-parse', 'HEAD').trim() });
  const scope = { projectId: 'order', module: 'libs/core' };
  const inventory = await call('list_java_modules', { projectId: 'order', revision: 'HEAD' });
  assert.equal(inventory.sha, loop.sha);
  assert.deepEqual(inventory.modules.find(m => m.module === scope.module),
    { module: scope.module, javaFiles: 1, testFiles: 1, pom: false });
  assert.ok(inventory.modules.some(m => m.module === '' && m.pom));
  const original = await call('list_java_modules', { projectId: 'order', revision: 'defect' });
  assert.deepEqual(original.modules.map(m => m.module), ['']);
  const reversed = await call('list_java_modules', { projectId: 'order', base: loop.sha, revision: 'defect' });
  assert.equal(reversed.baseSha, loop.sha);
  const removed = reversed.modules.find(m => m.module === scope.module);
  assert.equal(removed.status, 'DELETED');
  assert.equal(removed.production.deleted, 1);
  assert.equal(removed.tests.deleted, 1);
  const services = 'libs/core/src/main/resources/META-INF/services';
  mkdirSync(join(repo, services), { recursive: true });
  writeFileSync(join(repo, services, 'sample.Plugin'), 'sample.Model');
  git(repo, 'add', services);
  git(repo, 'commit', '-m', 'Change only the service descriptor');
  const resourceDiff = await call('list_java_modules', { projectId: 'order', base: loop.sha, revision: 'HEAD' });
  const core = resourceDiff.modules.find(m => m.module === scope.module);
  assert.equal(core.status, 'MODIFIED');
  assert.equal(core.production.total + core.tests.total, 0);
  assert.equal(core.resources.production.added, 1);
  assert.deepEqual(core.resources.services, [{ path: services + '/sample.Plugin', kind: 'ADDED' }]);
  const moduleAudit = await call('catalog_junit', { ...scope, sha: loop.sha });
  assert.equal(moduleAudit.module, scope.module);
  assert.deepEqual(moduleAudit.methods.map(m => m.path), ['libs/core/src/test/java/sample/ModelTest.java']);
  const scoped = await call('analyze_versions', { ...scope, base: 'defect', target: loop.sha });
  assert.equal(scoped.module, scope.module);
  assert.deepEqual(scoped.changes.map(c => c.type), ['sample.Model']);
  const scopedDraft = await call('draft_plan', { analysisId: scoped.analysisId });
  assert.equal(scopedDraft.analysisId, scoped.analysisId);
  const nested = await call('class_integration_order', { ...scope, sha: loop.sha });
  assert.equal(nested.classes, 1);
  assert.equal(nested.module, scope.module);
  assert.deepEqual(nested.groups[0].order, ['sample.Model']);
  const diff = await call('compare_class_integration', { ...scope, baseSha: loop.sha, targetSha: loop.sha });
  assert.equal(diff.module, scope.module);
  for (const module of ['missing', '../core']) {
    assert.equal((await client.callTool({ name: 'class_integration_order',
      arguments: { projectId: 'order', sha: loop.sha, module } })).isError, true);
  }
  const link = loop.pending.find(p => p.path === source);
  assert.equal(link.returnPath.length, 2);
  assert.equal(link.returnPath[0].from, link.to);
  assert.equal(link.returnPath[1].to, link.from);
  console.log('MCP project selection, immutable catalog, CLI confirmation and retrieval passed.');
} finally {
  await client.close();
}
