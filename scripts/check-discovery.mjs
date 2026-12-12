import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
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
const head = scan('HEAD');
assert.equal(head.sha, git(repo, 'rev-parse', 'HEAD').trim());
assert.deepEqual(head.methods.map(m => m.test).sort(), ['Legacy#ok', 'check.More#ok', 'check.More#direct',
  ...previous.methods.map(m => m.test)].sort());
assert.ok(head.warnings.some(w => w.includes('Broken.java')));
assert.ok(head.warnings.some(w => w.includes('overloaded')));
console.log('Verified JUnit 4 and Jupiter discovery, source warnings and committed snapshots.');
