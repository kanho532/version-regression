import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { root } from './runtime.mjs';

function check(args, overrides, expected) {
  const result = spawnSync(process.execPath, ['scripts/doctor.mjs', '--json', ...args], {
    cwd: root, encoding: 'utf8', timeout: 180000, windowsHide: true, env: { ...process.env, ...overrides }
  });
  if (result.error) throw result.error;
  assert.equal(result.status, expected, result.stderr + result.stdout);
  const data = JSON.parse(result.stdout);
  assert.equal(data.ok, expected === 0);
  assert.equal(data.checks.every(row => row.ok), data.ok);
  return data.checks;
}

const missing = { JAVA_HOME: join(root, '.local', 'missing-doctor-jdk') };
const offline = check(['--offline'], missing, 0);
assert.deepEqual(offline.map(row => row.id), ['node', 'reports']);
const normal = check([], {}, 0);
assert.deepEqual(normal.map(row => row.id), ['node', 'reports', 'git', 'jdk', 'maven', 'analysis', 'workbench', 'browser']);
const broken = check([], missing, 1);
assert.deepEqual(broken.map(row => row.id), normal.map(row => row.id));
for (const id of ['jdk', 'analysis']) {
  const row = broken.find(item => item.id === id);
  assert.equal(row.ok, false);
  assert.ok(row.hint.includes('JDK'));
}
assert.ok(broken.filter(row => ['reports', 'workbench', 'browser'].includes(row.id)).every(row => row.ok));
console.log('Verified offline and full readiness, missing JDK isolation and machine-readable status.');
