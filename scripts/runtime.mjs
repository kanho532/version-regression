import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';

export const root = dirname(dirname(fileURLToPath(import.meta.url)));
export const generatedArchive = () => process.env.VR_GENERATED_ARCHIVE || join(root, '.local');
export const fixtureSources = join(root, 'fixtures', 'order-app');
export const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
export const javac = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'javac') : 'javac';

export function run(program, args, options = {}) {
  return execFileSync(program, args, { cwd: root, encoding: 'utf8', timeout: 90_000, ...options });
}

export function git(repo, ...args) {
  return run('git', ['-C', repo, ...args]);
}

export function analyze(repo, base, target, depth = 3, catalog = join(root, 'fixtures', 'catalog.json')) {
  const args = ['-jar', join(root, 'target', 'version-regression.jar'), repo, base, target,
    catalog, String(depth)];
  return JSON.parse(run(java, args, { maxBuffer: 64 * 1024 * 1024 }));
}

export function writeJson(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n', 'utf8');
}
