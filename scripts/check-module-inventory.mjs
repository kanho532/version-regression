import assert from 'node:assert/strict';
import { moduleInventory } from './module-inventory.mjs';

const blob = (path, mode = '100644') => mode + ' blob ' + 'a'.repeat(40) + '\t' + path + '\0';
const tree = [
  blob('pom.xml'), blob('src/main/java/pkg/Main.java'),
  blob('libs/a/src/main/java/A.java', '100755'), blob('libs/a/pom.xml'),
  blob('libs/a/src/test/java/ATest.java'), blob('libs/a/src/test/java/ATest.class'),
  blob('libs/a/src/main/java/Link.java', '120000'), blob('libs/other/src/test/java/OnlyTest.java'),
  blob('not-a-src/main/java/Fake.java'), blob('space here/src/main/java/X.java'),
  blob('libs/other/pom.xml', '120000')
].join('');
assert.deepEqual(moduleInventory(tree), {
  modules: [
    { module: '', javaFiles: 1, testFiles: 0, pom: true },
    { module: 'libs/a', javaFiles: 1, testFiles: 1, pom: true },
    { module: 'libs/other', javaFiles: 0, testFiles: 1, pom: false }
  ],
  unsupported: ['space here']
});
assert.deepEqual(moduleInventory(''), { modules: [], unsupported: [] });
console.log('Verified Java roots, nested modules, tests, unsupported paths and link exclusion.');

const modified = path => blob(path).replace('a'.repeat(40), 'b'.repeat(40));
const next = tree.replace(blob('libs/a/src/main/java/A.java', '100755'), modified('libs/a/src/main/java/A.java'))
  .replace(blob('libs/a/src/test/java/ATest.java'), blob('libs/a/src/test/java/NewTest.java'))
  .replace(blob('libs/other/src/test/java/OnlyTest.java'), blob('new/src/test/java/OnlyTest.java'))
  .replace(blob('pom.xml'), modified('pom.xml'));
const comparison = moduleInventory(next, tree);
const [root, core, removed, added] = comparison.modules;
assert.equal(root.pomChanged, true);
assert.equal(root.status, 'MODIFIED');
assert.equal(root.production.total, 0);
assert.equal(core.pomChanged, false);
assert.deepEqual(core.production, { added: 0, deleted: 0, modified: 1, total: 1 });
assert.deepEqual(core.tests, { added: 1, deleted: 1, modified: 0, total: 2 });
assert.equal(removed.status, 'DELETED');
assert.equal(removed.base.testFiles, 1);
assert.equal(removed.testFiles, 0);
assert.equal(added.status, 'ADDED');
assert.equal(added.tests.added, 1);
assert.ok(moduleInventory(tree, tree).modules.every(row => row.status === 'UNCHANGED'));
assert.deepEqual(moduleInventory('', tree).unsupported, ['space here']);
console.log('Verified source edits, module removal, test moves, POM-only edits and identical revisions.');

const service = 'libs/a/src/main/resources/META-INF/services/example.Plugin';
const testData = 'libs/a/src/test/resources/sample/src/main/java/Embedded.java';
const beforeResources = tree + blob(service) + blob(testData);
const afterResources = tree + modified(service) + modified(testData) +
  blob('libs/a/src/main/resources/config.json') + blob('libs/a/src/test/resources/example/pom.xml') +
  blob('libs/a/src/main/resources/link', '120000');
const resourceDiff = moduleInventory(afterResources, beforeResources);
assert.deepEqual(resourceDiff.modules.map(row => row.module), ['', 'libs/a', 'libs/other']);
const changed = resourceDiff.modules[1];
assert.equal(changed.status, 'MODIFIED');
assert.equal(changed.production.total + changed.tests.total, 0);
assert.deepEqual(changed.resources.production, { added: 1, deleted: 0, modified: 1, total: 2 });
assert.deepEqual(changed.resources.tests, { added: 1, deleted: 0, modified: 1, total: 2 });
assert.deepEqual(changed.resources.services, [{ path: service, kind: 'MODIFIED' }]);
assert.deepEqual(moduleInventory(tree, beforeResources).modules[1].resources.services,
  [{ path: service, kind: 'DELETED' }]);
assert.equal(moduleInventory(tree + blob(testData), tree).modules[1].status, 'MODIFIED');
assert.ok(moduleInventory(afterResources, afterResources).modules.every(row => row.status === 'UNCHANGED'));
console.log('Verified resource-only edits, embedded projects, service descriptors and test assets.');
