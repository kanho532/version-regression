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
const expected = { Checkout: 90, ReferenceClient: 90, StaticClient: 100, OtherClient: 100, RegularClient: 100 };
const ids = Object.keys(expected);
const test = join(repo, 'src/test/java/shop');
mkdirSync(test, { recursive: true });
writeFileSync(join(test, 'Probe.java'), `package shop;
public class Probe {
    public static void main(String[] args) {
        Rate active = java.util.ServiceLoader.load(Rate.class).findFirst().orElseThrow();
        DefaultRate regular = new DefaultRate();
        System.out.println("Checkout=" + Checkout.total(active));
        System.out.println("ReferenceClient=" + new ReferenceClient().bind(active).getAsInt());
        System.out.println("StaticClient=" + new StaticClient().total());
        System.out.println("OtherClient=" + new OtherClient().total(regular));
        System.out.println("RegularClient=" + new RegularClient().total(regular));
    }
}`);
function commit(message, providers) {
  writeFileSync(join(services, 'shop.Rate'), providers);
  git(repo, 'add', 'src');
  git(repo, '-c', 'commit.gpgSign=false', 'commit', '-qm', message);
  const output = join(repo, message);
  const sources = git(repo, 'ls-files', 'src/main/java', 'src/test/java').trim().split('\n');
  run(javac, ['-d', output, ...sources], { cwd: repo });
  const lines = run(java, ['-cp', [output, join(repo, 'src/main/resources')].join(process.platform === 'win32' ? ';' : ':'),
    'shop.Probe'], { cwd: repo }).trim().split(/\r?\n/);
  const actual = Object.fromEntries(lines.map(line => {
    const [id, value] = line.split('=');
    return [id, Number(value)];
  }));
  assert.deepEqual(Object.keys(actual), ids);
  return { sha: git(repo, 'rev-parse', 'HEAD').trim(), actual };
}
const baseline = commit('before', 'shop.Promo\nshop.DefaultRate\n');
const reordered = commit('reordered', 'shop.DefaultRate\nshop.Promo\n');
const commented = commit('comments', '# preferred\nshop.Promo # first\nshop.DefaultRate\nshop.Promo\n');
source('Promo', 'public class Promo implements SpecialRate { public int cents() { return 95; } }');
const changed = commit('changed', 'shop.Promo\nshop.DefaultRate\n');
unlinkSync(join(src, 'Promo.java'));
const target = commit('after', 'shop.DefaultRate\n');
for (const [run, cents] of [[baseline, 90], [changed, 95], [target, 100], [reordered, 100], [commented, 90]]) {
  assert.deepEqual(run.actual, { ...expected, Checkout: cents, ReferenceClient: cents });
}
const catalog = join(repo, 'catalog.json');
writeJson(catalog, { cases: ids.map(id => ({ id, title: id, revision: 1, types: ['shop.' + id] })) });
const config = analyze(repo, baseline.sha, reordered.sha, 3, catalog);
assert.deepEqual(config.changes, []);
assert.deepEqual(config.recommendations.map(r => r.caseId).sort(), ['Checkout', 'ReferenceClient']);
assert.deepEqual(config.diagnostics.outsideJavaScope, []);
assert.deepEqual(config.fileBaseline, []);
assert.deepEqual(config.serviceChanges[0].before, ['shop.Promo', 'shop.DefaultRate']);
assert.deepEqual(config.serviceChanges[0].after, ['shop.DefaultRate', 'shop.Promo']);
const cosmetic = analyze(repo, baseline.sha, commented.sha, 3, catalog);
assert.deepEqual(cosmetic.serviceChanges, []);
assert.deepEqual(cosmetic.recommendations, []);
const modified = analyze(repo, baseline.sha, changed.sha, 3, catalog);
assert.deepEqual(modified.recommendations.map(r => r.caseId).sort(), ['Checkout', 'ReferenceClient']);
assert.deepEqual(modified.recommendations[0].reasons.map(r => r.side), ['BASE', 'TARGET']);
const report = analyze(repo, baseline.sha, target.sha, 3, catalog);
writeJson(join(repo, 'report.json'), report);
console.log('Actual checkout cents:', baseline.actual.Checkout, '->', changed.actual.Checkout, '->', target.actual.Checkout, repo);
assert.deepEqual(report.removedTypes, ['shop.Promo']);
assert.deepEqual(report.recommendations.map(r => r.caseId).sort(), ['Checkout', 'ReferenceClient']);
for (const r of report.recommendations) {
  assert.equal(r.reasons.length, 1);
  assert.equal(r.reasons[0].side, 'BASE');
  assert.equal(r.reasons[0].path[0].kind, 'INTERFACE_DISPATCH');
}
function sample(analysis, version, label) {
  assert.equal(analysis.baseSha, baseline.sha);
  assert.equal(analysis.targetSha, version.sha);
  const observations = ids.map(id => ({ id, expected: expected[id], before: baseline.actual[id], after: version.actual[id] }));
  const relevant = observations.filter(o => o.before === o.expected && o.after !== o.expected).map(o => o.id);
  const rows = evaluate(analysis, ids, relevant);
  assert.deepEqual(relevant, ['Checkout', 'ReferenceClient']);
  assert.equal(rows.find(r => r.strategy === 'target3').recall, version === target ? 0 : 1);
  assert.equal(rows.find(r => r.strategy === 'dual3').recall, 1);
  const paths = analysis.recommendations.flatMap(r => r.reasons.map(reason =>
    ({ id: r.caseId, side: reason.side, edges: reason.path })));
  return { base: '原始实现', target: label, baseSha: baseline.sha, targetSha: version.sha,
    observations, paths, relevant, rows, serviceChanges: analysis.serviceChanges,
    outsideJavaScope: analysis.diagnostics.outsideJavaScope.length };
}
const samples = [sample(modified, changed, '修改优惠实现'), sample(report, target, '删除优惠实现'),
  sample(config, reordered, '仅调整服务顺序')];
const experiments = join(root, '.local', 'experiments');
mkdirSync(experiments, { recursive: true });
const directory = mkdtempSync(join(experiments, 'dispatch-'));
writeJson(join(directory, 'analysis-1.json'), modified);
writeJson(join(directory, 'analysis-2.json'), report);
writeJson(join(directory, 'analysis-3.json'), config);
writeJson(join(directory, 'execution.json'), samples);
console.log('Experiment:', directory);
console.log('Verified deleted provider, interface dispatch, method reference, static and concrete controls.');
