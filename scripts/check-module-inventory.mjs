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
