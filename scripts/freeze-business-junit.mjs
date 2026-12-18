import { readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import assert from 'node:assert/strict';
import { root } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';

const files = {};
function visit(path) {
  if (Object.hasOwn(files, path)) return;
  const content = readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n');
  files[path] = fingerprint(content);
  if (path.endsWith('.mjs')) {
    for (const match of content.matchAll(/from ['"](\.\/[\w-]+\.mjs)['"]/g)) visit(posix.join(posix.dirname(path), match[1]));
  }
}
for (const file of ['BUSINESS_JUNIT_PROTOCOL.md', 'pom.xml', 'package.json', 'package-lock.json',
  'scripts/freeze-business-junit.mjs', 'scripts/junit-libraries.json', 'scripts/business-junit-service.mjs',
  'scripts/check-business-bindings.mjs', 'scripts/check-business-junit.mjs', 'scripts/workbench.mjs',
  'web/business-junit.js', 'web/index.html', 'web/workspace.css',
  'src/main/java/edu/graduation/regression/BusinessInventory.java',
  'src/main/java/edu/graduation/regression/BranchInventory.java']) visit(file);
const output = join(root, 'business-junit-freeze.json');
if (process.argv[2] === '--create')
  writeFileSync(output, JSON.stringify({ time: new Date().toISOString(), files }, null, 2) + '\n', { flag: 'wx' });
const bytes = readFileSync(output, 'utf8').replaceAll('\r\n','\n');
const record = JSON.parse(bytes);
assert.deepEqual(files, record.files);
console.log('Freeze', record.time, Object.keys(files).length, fingerprint(bytes));
