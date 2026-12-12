import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createFixture } from './create-fixture.mjs';
import { analyze, git, writeJson } from './runtime.mjs';

const repo = createFixture();
const path = 'src/main/java/demo/order/Prices.java';
function commit(body, message) {
  writeFileSync(join(repo, path), body);
  git(repo, 'add', path);
  git(repo, '-c', 'commit.gpgSign=false', 'commit', '-qm', message);
}
const before = `package demo.order;
class Prices {
    Prices(int value) { }
    int price(int n) { return n; }
    int price(String n) { return n.length(); }
    void remove() {}
    void print(String... lines) {}
    class Nested { int rate() { return 1; } }
}
record Amount(int value) {
    Amount { if (value < 0) throw new IllegalArgumentException(); }
}
class Fields { int value = 1; }
class NumericClient {
    int quote(Prices p) { return calculate(p); }
    int calculate(Prices p) { return p.price(3); }
}
class TextClient { int quote(Prices p) { return p.price("3"); } }
class ReferenceClient {
    java.util.function.IntUnaryOperator bind(Prices p) { return p::price; }
}
`;
commit(before, 'Define pricing methods');
const after = before.replace('value) { }', 'value) { System.out.println(value); }')
  .replace('return n;', 'return n + 1;')
  .replace('return n.length();', '/* note */ return n.length();')
  .replace('void remove()', '\n    void add()')
  .replace('String...', 'String[]')
  .replace('return 1;', 'return 2;')
  .replace('value < 0', 'value <= 0')
  .replace('value = 1', 'value = 2');
commit(after, 'Change overload, constructor, record, field and nested method');
const catalog = join(repo, 'paths.json');
writeJson(catalog, { cases: ['NumericClient', 'TextClient', 'ReferenceClient'].map(id =>
  ({ id, title: id, revision: 1, types: ['demo.order.' + id] })) });
const report = analyze(repo, 'HEAD~1', 'HEAD', 3, catalog);
const paths = id => report.recommendations.find(r => r.caseId === id).methodPaths;
assert.deepEqual(paths('TextClient'), []);
for (const side of ['BASE', 'TARGET']) {
  const chain = paths('NumericClient').find(r => r.side === side && r.caller.signature === 'quote(Prices)');
  assert.deepEqual(chain.calls.map(c => c.to.signature), ['calculate(Prices)', 'price(int)']);
  assert.match((side === 'BASE' ? before : after).split('\n')[chain.calls[1].line - 1], /return p\.price\(3\)/);
  const reference = paths('ReferenceClient').find(r => r.side === side);
  assert.equal(reference.calls[0].kind, 'METHOD_REFERENCE');
  assert.equal(reference.changed.signature, 'price(int)');
}
const methods = type => report.changes.find(c => c.type === 'demo.order.' + type).methods;
assert.deepEqual(methods('Prices').map(m => [m.signature, m.kind]), [
  ['<init>(int)', 'MODIFIED'], ['add()', 'ADDED'], ['price(int)', 'MODIFIED'],
  ['print(String[])', 'MODIFIED'], ['remove()', 'DELETED']
]);
assert.equal(methods('Prices')[1].before, null);
assert.equal(methods('Prices')[1].after.startLine, 7);
assert.equal(methods('Prices').at(-1).after, null);
assert.equal(methods('Prices').at(-1).before.endLine, 6);
assert.equal(methods('Prices.Nested')[0].signature, 'rate()');
assert.equal(methods('Amount')[0].signature, '<init>(int)');
assert.deepEqual(methods('Fields'), []);
console.log('Verified overload isolation, constructors, comments, nested types, varargs, field-only and source ranges.');
