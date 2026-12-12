import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createFixture } from './create-fixture.mjs';
import { git, java, root, run } from './runtime.mjs';

const repo = createFixture();
const write = (name, source) => writeFileSync(join(repo, 'src/test/java', name + '.java'), source);
write('Legacy', 'import org.junit.Test; public class Legacy { @Test public void ok() {} @Test void hidden() {} }');
write('Ignored', 'import org.junit.jupiter.api.*; @Disabled class Ignored { @Test void ignored() {} }');
write('Other', 'import custom.Test; class Other { @Test void wrong() {} }');
write('Broken', 'class Broken { ???');
write('More', 'package check; import org.junit.jupiter.api.*; class More { ' +
  '@Test void ok() {} @Disabled @Test void off() {} @Test void arg(int i) {} ' +
  '@Test void overloaded() {} void overloaded(int i) {} @Test static void nope() {} ' +
  '@org.junit.jupiter.api.Test void direct() {} }');
git(repo, 'add', 'src/test/java');
git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'Add discovery cases');
write('More', 'class Uncommitted {}');
const scan = ref => JSON.parse(run(java, ['-jar', join(root, 'target/version-regression.jar'), '--junit', repo, ref]));
const previous = scan('baseline');
assert.equal(previous.methods.length, 3);
for (const item of previous.methods) {
  assert.equal(item.targets.length, 1);
  const stock = item.test.endsWith('#availableStock');
  assert.equal(item.targets[0].type, stock ? 'demo.order.InventoryService' : 'demo.order.CheckoutService');
  assert.equal(item.targets[0].kind, stock ? 'TYPE' : 'FIELD');
  assert.ok(item.targets[0].testLine > item.line && item.targets[0].declarationLine > 0);
}
const head = scan('HEAD');
assert.equal(head.sha, git(repo, 'rev-parse', 'HEAD').trim());
assert.deepEqual(head.methods.map(m => m.test).sort(), ['Legacy#ok', 'check.More#ok', 'check.More#direct',
  ...previous.methods.map(m => m.test)].sort());
assert.ok(head.warnings.some(w => w.includes('Broken.java')));
assert.ok(head.warnings.some(w => w.includes('overloaded')));
console.log('Verified JUnit 4 and Jupiter discovery, source warnings and committed snapshots.');

for (const pkg of ['first', 'second']) {
  const folder = join(repo, 'src/main/java', pkg);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'Rates.java'), 'package ' + pkg +
    '; public class Rates { public static int rate() { return 1; } }');
}
write('Imported', 'import first.Rates; import static second.Rates.rate; class Imported { ' +
  '@org.junit.jupiter.api.Test void usage() { rate(); Rates.rate(); } }');
write('Ambiguous', 'import first.*; import second.*; class Ambiguous { ' +
  '@org.junit.jupiter.api.Test void usage() { Rates.rate(); } }');
write('Scoped', 'class Scoped { first.Rates rates; @org.junit.jupiter.api.Test void usage() { ' +
  'var rates = "shadow"; rates.length(); second.Rates.rate(); } }');
write('Helpers', [
  'class Helpers {',
  '  @org.junit.jupiter.api.Test void usage() { this.firstStep(); shorter(); }',
  '  void firstStep() { deep(); }',
  '  void deep() { shorter(); }',
  '  void shorter() { first.Rates.rate(); next(); }',
  '  void next() { second.Rates.rate(); shorter(); }',
  '  @org.junit.jupiter.api.Test void ambiguous() { choose(1); }',
  '  void choose(int n) { first.Rates.rate(); }',
  '  void choose(long n) { second.Rates.rate(); }',
  '  @org.junit.jupiter.api.Test void direct() { shorter(); first.Rates.rate(); }',
  '  @org.junit.jupiter.api.Test void other() { new Object().toString(); }',
  '  void toString(int n) { first.Rates.rate(); }',
  '}'
].join('\n'));
write('Tools', 'package support; import first.Rates; public class Tools { ' +
  'public static void verify() { Rates.rate(); } public void instance() { Bridge.run(); } }');
write('OtherTools', 'package different; class Tools { static void verify() { second.Rates.rate(); } }');
write('Bridge', 'package support; import second.Rates; class Bridge { static void run() { Rates.rate(); new Tools().instance(); } }');
write('Cross', 'package checks; import support.Tools; import static support.Tools.verify; class Cross { ' +
  'private final Tools tools = new Tools(); ' +
  '@org.junit.jupiter.api.Test void field() { this.tools.instance(); } ' +
  '@org.junit.jupiter.api.Test void qualified() { Tools.verify(); } ' +
  '@org.junit.jupiter.api.Test void imported() { verify(); } ' +
  '@org.junit.jupiter.api.Test void shadowed() { Object tools = null; tools.toString(); } ' +
  'void dispatch(Tools input) { input.instance(); } ' +
  '@org.junit.jupiter.api.Test void parameter() { dispatch(new Tools()); } ' +
  '@org.junit.jupiter.api.Test void explicitLocal() { Tools local = new Tools(); local.instance(); } ' +
  '@org.junit.jupiter.api.Test void inferredLocal() { var local = new Tools(); local.instance(); } ' +
  '@org.junit.jupiter.api.Test void restored() { { Object tools = null; } tools.instance(); } ' +
  '@org.junit.jupiter.api.Test void beforeShadow() { tools.instance(); Object tools = null; } ' +
  '@org.junit.jupiter.api.Test void loop() { for (Tools local : new Tools[0]) local.instance(); } ' +
  '@org.junit.jupiter.api.Test void lambda() { java.util.function.Consumer<Tools> c = tools -> tools.instance(); } ' +
  'Tools factory() { return new Tools(); } ' +
  '@org.junit.jupiter.api.Test void unresolved() { var tools = factory(); tools.instance(); } ' +
  '@org.junit.jupiter.api.Test void created() { new Tools().instance(); } }');
git(repo, 'add', 'src');
git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'Add type resolution cases');
const scanned = scan('HEAD');
const hints = owner => scanned.methods.find(m => m.test === owner + '#usage').targets.map(t => [t.type, t.kind]);
assert.deepEqual(hints('Imported'), [['second.Rates', 'STATIC_IMPORT'], ['first.Rates', 'CALL_SCOPE']]);
assert.deepEqual(hints('Ambiguous'), []);
assert.deepEqual(hints('Scoped'), [['second.Rates', 'CALL_SCOPE']]);
console.log('Verified static and explicit imports, ambiguous wildcards, fully qualified calls and shadowed fields.');

const targets = name => scanned.methods.find(m => m.test === 'Helpers#' + name).targets;
assert.deepEqual(targets('usage').map(t => t.type), ['first.Rates', 'second.Rates']);
const hops = target => target.via.map(({ caller, callee, line }) => ({ caller, callee, line }));
assert.deepEqual(hops(targets('usage')[0]), [{ caller: 'usage', callee: 'shorter', line: 2 }]);
assert.deepEqual(hops(targets('usage')[1])[1], { caller: 'shorter', callee: 'next', line: 5 });
assert.deepEqual(targets('direct')[0].via, []);
assert.deepEqual(targets('ambiguous'), []);
assert.deepEqual(targets('other'), []);
console.log('Verified shortest helper routes, cycles, direct evidence and overload ambiguity.');

const cross = name => scanned.methods.find(m => m.test === 'checks.Cross#' + name).targets;
for (const name of ['qualified', 'imported']) {
  assert.deepEqual(cross(name).map(t => t.type), ['first.Rates']);
  assert.equal(cross(name)[0].via[0].calleeType, 'support.Tools');
}
for (const name of ['field', 'created', 'explicitLocal', 'inferredLocal', 'restored', 'beforeShadow', 'loop']) {
  assert.deepEqual(cross(name).map(t => t.type), ['second.Rates']);
  assert.deepEqual(cross(name)[0].via.map(hop => hop.calleeType), ['support.Tools', 'support.Bridge']);
  assert.equal(cross(name)[0].via[1].callerPath, 'src/test/java/Tools.java');
  assert.equal(cross(name)[0].via[1].calleePath, 'src/test/java/Bridge.java');
}
for (const name of ['shadowed', 'unresolved', 'lambda']) assert.deepEqual(cross(name), [], name);
assert.deepEqual(cross('parameter')[0].via.map(h => h.calleeType), ['checks.Cross', 'support.Tools', 'support.Bridge']);
console.log('Verified cross-class helper calls, package isolation, typed fields and cyclic construction.');
