import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { analyze, git, java, javac, root, run, writeJson } from './runtime.mjs';
import { evaluate } from './experiment.mjs';

const parent = join(root, '.local', 'fixtures');
mkdirSync(parent, { recursive: true });
const repo = mkdtempSync(join(parent, 'dispatch-'));
const src = join(repo, 'src/main/java/shop');
mkdirSync(src, { recursive: true });
git(repo, 'init', '--quiet');
git(repo, 'config', 'core.autocrlf', 'false');
git(repo, 'config', 'user.name', 'Dispatch Fixture');
git(repo, 'config', 'user.email', 'dispatch@example.invalid');
const source = (name, body) => writeFileSync(join(src, name + '.java'), 'package shop;\n' + body + '\n');
source('Rate', 'public interface Rate { int cents(); static int standard() { return 100; } }');
source('SpecialRate', 'public interface SpecialRate extends Rate {}');
source('RegularRate', 'public interface RegularRate extends Rate {}');
source('RegularClient', 'class RegularClient { int total(RegularRate r) { return r.cents(); } }');
source('Promo', 'public class Promo implements SpecialRate { public int cents() { return 90; } }');
source('DefaultRate', 'public class DefaultRate implements RegularRate { public int cents() { return 100; } }');
source('StaticClient', 'class StaticClient { int total() { return Rate.standard(); } }');
source('OtherClient', 'class OtherClient { int total(DefaultRate r) { return r.cents(); } }');
source('ReferenceClient', 'class ReferenceClient { java.util.function.IntSupplier bind(Rate r) { return r::cents; } }');
source('Checkout', `public class Checkout {
    static int total(Rate rate) { return rate.cents(); }
    public static void main(String[] args) {
        Rate active = java.util.ServiceLoader.load(Rate.class).findFirst().orElseThrow();
        System.out.println(total(active));
    }
}`);
const services = join(repo, 'src/main/resources/META-INF/services');
mkdirSync(services, { recursive: true });
function commit(message, providers) {
  writeFileSync(join(services, 'shop.Rate'), providers);
  git(repo, 'add', 'src');
  git(repo, '-c', 'commit.gpgSign=false', 'commit', '-qm', message);
  const output = join(repo, message);
  const sources = git(repo, 'ls-files', 'src/main/java').trim().split('\n');
  run(javac, ['-d', output, ...sources], { cwd: repo });
  return run(java, ['-cp', [output, join(repo, 'src/main/resources')].join(process.platform === 'win32' ? ';' : ':'),
    'shop.Checkout'], { cwd: repo }).trim();
}
const baseline = commit('before', 'shop.Promo\nshop.DefaultRate\n');
source('Promo', 'public class Promo implements SpecialRate { public int cents() { return 95; } }');
const changed = commit('changed', 'shop.Promo\nshop.DefaultRate\n');
unlinkSync(join(src, 'Promo.java'));
const target = commit('after', 'shop.DefaultRate\n');
assert.deepEqual([baseline, changed, target], ['90', '95', '100']);
const catalog = join(repo, 'catalog.json');
const ids = ['Checkout', 'ReferenceClient', 'StaticClient', 'OtherClient', 'RegularClient'];
writeJson(catalog, { cases: ids.map(id => ({ id, title: id, revision: 1, types: ['shop.' + id] })) });
const modified = analyze(repo, 'HEAD~2', 'HEAD~1', 3, catalog);
assert.deepEqual(modified.recommendations.map(r => r.caseId).sort(), ['Checkout', 'ReferenceClient']);
assert.deepEqual(modified.recommendations[0].reasons.map(r => r.side), ['BASE', 'TARGET']);
const report = analyze(repo, 'HEAD~2', 'HEAD', 3, catalog);
writeJson(join(repo, 'report.json'), report);
console.log('Actual checkout cents:', baseline, '->', changed, '->', target, repo);
assert.deepEqual(report.removedTypes, ['shop.Promo']);
assert.deepEqual(report.recommendations.map(r => r.caseId).sort(), ['Checkout', 'ReferenceClient']);
for (const r of report.recommendations) {
  assert.equal(r.reasons.length, 1);
  assert.equal(r.reasons[0].side, 'BASE');
  assert.equal(r.reasons[0].path[0].kind, 'INTERFACE_DISPATCH');
}
const rows = evaluate(report, ids, ['Checkout']);
assert.equal(rows.find(r => r.strategy === 'target3').recall, 0);
assert.equal(rows.find(r => r.strategy === 'dual3').recall, 1);
console.log('Verified deleted provider, interface dispatch, method reference, static and concrete controls.');
