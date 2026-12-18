import { readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { root } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';
import assert from 'node:assert/strict';

const manifest = join(root, 'junit-freeze.json');
const files = {};
function visit(path) {
  if (files[path]) return;
  const code = readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n');
  files[path] = fingerprint(code);
  if (path.endsWith('.mjs')) {
    for (const m of code.matchAll(/from ['"](\.\/[\w-]+\.mjs)['"]/g)) visit(posix.join(posix.dirname(path), m[1]));
  }
}
for (const path of ['JUNIT_HOLDOUT.md', 'package-lock.json', 'pom.xml', 'scripts/junit-cli.mjs',
  'scripts/check-junit-ai.mjs', 'scripts/junit-freeze.mjs', 'src/main/java/edu/graduation/regression/Main.java',
  'src/main/java/edu/graduation/regression/BranchInventory.java']) visit(path);
if (process.argv[2] === '--create') {
  writeFileSync(manifest, JSON.stringify({ frozenAt: new Date().toISOString(), files }, null, 2) + '\n', { flag: 'wx' });
}
const bytes = readFileSync(manifest);
const frozen = JSON.parse(bytes);
assert.deepEqual(files, frozen.files);
console.log({ frozenAt: frozen.frozenAt, files: Object.keys(files).length, manifestHash: fingerprint(bytes) });
