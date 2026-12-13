import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createFixture } from './create-fixture.mjs';
import { git, java, root, run } from './runtime.mjs';

const repo = createFixture();
const module = 'libs/core';
const scope = join(repo, module);
const src = 'src/main/java/demo/order/';
const commit = message => {
  git(repo, 'add', '--all');
  git(repo, 'commit', '-m', message);
  return git(repo, 'rev-parse', 'HEAD').trim();
};
const jar = join(root, 'target/version-regression.jar');
const analyze = (base, target, directory = module) => JSON.parse(run(java, [
  '-jar', jar, repo, base, target, join(root, 'fixtures/catalog.json'), '3', directory
], { stdio: 'pipe' }));

git(repo, 'checkout', '--detach', 'defect');
for (const path of git(repo, 'ls-files', '-z', 'src').split('\0').filter(Boolean)) {
  mkdirSync(dirname(join(scope, path)), { recursive: true });
  copyFileSync(join(repo, path), join(scope, path));
}
writeFileSync(join(scope, src, 'Outgoing.java'), 'package demo.order; class Outgoing {}');
writeFileSync(join(repo, 'Incoming.java'), 'package demo.order; class Incoming {}');
writeFileSync(join(scope, src, 'Stock.java'), 'package demo.order; public interface Stock { int count(); }');
writeFileSync(join(scope, src, 'InventoryService.java'),
  'package demo.order; public class InventoryService implements Stock { public int count(){ return 1; } }');
writeFileSync(join(scope, src, 'Warehouse.java'),
  'package demo.order; class Warehouse { int read(Stock stock){ return stock.count(); } }');
const base = commit('Add nested copy of order application');
const rule = src + 'DiscountPolicy.java';
writeFileSync(join(scope, rule), git(repo, 'show', 'fixed:' + rule));
writeFileSync(join(repo, src, 'InventoryService.java'), 'package demo.order; class InventoryService {}');
renameSync(join(scope, src, 'Outgoing.java'), join(repo, 'Outgoing.java'));
renameSync(join(repo, 'Incoming.java'), join(scope, src, 'Incoming.java'));
const target = commit('Fix only nested discount and move files across boundary');
const result = analyze(base, target);
assert.equal(result.module, module);
assert.deepEqual(result.files.map(f => f.kind).sort(), ['ADD', 'DELETE', 'MODIFY']);
assert.ok(result.files.every(f => [f.oldPath, f.newPath].every(p => !p || p.startsWith(module + '/'))));
assert.deepEqual(result.changes.map(c => c.type).sort(), ['demo.order.DiscountPolicy', 'demo.order.Incoming', 'demo.order.Outgoing']);
assert.deepEqual(result.recommendations.map(r => r.caseId).sort(), ['TC-NORMAL', 'TC-ROUND']);
assert.ok(result.targetTests.methods.length > 0);
assert.ok(result.targetTests.methods.every(m => m.path.startsWith(module + '/src/test/java/')));
assert.deepEqual(JSON.parse(run(java, ['-jar', jar, '--junit', repo, target, module])), result.targetTests);
const services = join(scope, 'src/main/resources/META-INF/services');
mkdirSync(services, { recursive: true });
writeFileSync(join(services, 'demo.order.Stock'), 'demo.order.InventoryService');
const binding = commit('Register inventory provider');
const service = analyze(target, binding);
assert.deepEqual(service.recommendations.map(r => r.caseId), ['TC-STOCK']);
assert.equal(service.diagnostics.outsideJavaScope.length, 0);
assert.ok(service.impacts.some(i => i.affectedType === 'demo.order.Warehouse' && i.distance === 1));
assert.throws(() => analyze(base, target, 'libs/missing'), /No Java types/);
console.log('Verified module isolation, boundary moves, recommendations, JUnit paths and service bindings.');
