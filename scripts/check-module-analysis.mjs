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

writeFileSync(join(scope, src, 'ResourceReader.java'), [
  'package demo.order;',
  'class ResourceReader { void read(ClassLoader loader, String name){',
  '  loader.getResource("settings.json");',
  '  ResourceReader.class.getResource("/settings.json");',
  '  ResourceReader.class.getResource(name);',
  '  getResource("settings.json");',
  '} void getResource(String s){} }'
].join('\n'));
const reader = commit('Add static and dynamic resource reads');
writeFileSync(join(scope, 'src/main/resources/settings.json'), '{}');
writeFileSync(join(scope, 'src/main/resources/unmatched.txt'), 'untouched');
const config = commit('Add module resources');
const added = analyze(reader, config);
assert.deepEqual(added.resourceChanges.map(r => [r.side, r.line]), [['TARGET', 3], ['TARGET', 4]]);
assert.equal(added.diagnostics.outsideJavaScope.length, 1);
assert.ok(added.diagnostics.outsideJavaScope[0].newPath.endsWith('unmatched.txt'));
const deleted = analyze(config, reader);
assert.deepEqual(deleted.resourceChanges.map(r => [r.side, r.line]), [['BASE', 3], ['BASE', 4]]);
console.log('Verified module resource additions, deletions, dynamic paths and unrelated namesakes.');

writeFileSync(join(scope, src, 'Paths.java'),
  'package demo.order; class Paths { static final String NAME = "settings", EXT = ".json"; }');
writeFileSync(join(scope, src, 'ResourceReader.java'), [
  'package demo.order;',
  'class ResourceReader {',
  '  static final String KEY = Paths.NAME + Paths.EXT;',
  '  static String mutable = "settings.json";',
  '  static final String LOOP = ResourceReader.LOOP;',
  '  void read(ClassLoader loader){',
  '    final String name = ("sett" + "ings") + Paths.EXT;',
  '    loader.getResource(name);',
  '    ResourceReader.class.getResource("/" + KEY);',
  '    loader.getResource(mutable);',
  '    loader.getResource(LOOP);',
  '    loader.getResource(System.getProperty("name"));',
  '  }',
  '  void shadow(ClassLoader loader, String KEY){ loader.getResource(KEY); }',
  '}'
].join('\n'));
const constants = commit('Use constants, concatenation and shadowed resource names');
writeFileSync(join(scope, 'src/main/resources/settings.json'), '{"flag":true}');
const updated = commit('Change only settings');
const resolved = analyze(constants, updated);
assert.deepEqual(resolved.resourceChanges.map(r => r.line), [8, 9, 8, 9]);
for (const side of ['base', 'target']) {
  const messages = resolved.diagnostics[side].filter(d => d.startsWith('Unresolved resource path'));
  assert.deepEqual(messages.map(d => Number(d.split(':').at(-1))), [10, 11, 12, 14]);
}
console.log('Verified cross-file constants, shadowing, mutable values, cycles and runtime lookups.');
