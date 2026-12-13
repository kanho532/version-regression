import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, root } from './runtime.mjs';
import { design, digest, manifest, subjects, uniform } from './scalar-protocol.mjs';
import { modelInput } from './contract-planner.mjs';
import { profile } from './scalar-protocol.mjs';

const live = process.argv[2] === '--allow-remote';
const dir = join(root, '.local', 'scalar-study');
const inventory = {};
for (const [key, subject] of Object.entries(subjects)) {
  const repo = join(root, '.local', 'holdout-' + key);
  const cmd = (...args) => git(repo, '--no-replace-objects', ...args);
  assert.equal(cmd('rev-parse', 'HEAD').trim(), subject.sha);
  const path = subject.sourceRoot + subject.type.replaceAll('.', '/') + '.java';
  const source = cmd('cat-file', 'blob', subject.sha + ':' + path);
  const signature = 'public static ' + subject.returns + ' ' + subject.method + '(' + subject.argument + ' ';
  assert.equal(source.split(signature).length, 2);
  for (const [, from] of subject.faults) assert.equal(source.split(from).length, 2);
  const files = cmd('ls-tree', '-r', '--name-only', subject.sha).trim().split('\n');
  inventory[key] = { path, line: source.slice(0, source.indexOf(signature)).split('\n').length,
    sha: subject.sha, contractFiles: files.filter(f => /(?:^|\/)(?:openapi|swagger)\.(json|ya?ml)$/i.test(f)),
    query: modelInput(profile(subject)), uniform: uniform(subject) };
}
if (!live) console.log(JSON.stringify(inventory, null, 2));
else {
  mkdirSync(dir, { recursive: true });
  for (const [key, subject] of Object.entries(subjects)) {
    const file = join(dir, key + '.json');
    if (existsSync(file)) {
      console.log(key + ' 已有首轮记录，跳过生成。');
      continue;
    }
    let record;
    try {
      const proposed = await design(subject, true);
      assert.deepEqual(proposed.manifest, manifest(subject, proposed.plan));
      record = { ...proposed, inventory: inventory[key] };
    } catch (error) {
      if (!error.attempts) throw error;
      record = { rejected: true, attempts: error.attempts, inventory: inventory[key] };
    }
    writeFileSync(file, JSON.stringify(record, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ key, digest: digest(record), rounds: record.attempts.length,
      inputs: record.manifest?.map(c => c.step.input), rejected: record.rejected, usage: record.usage }));
  }
}
