// Held-out evaluation data only. Never imported by the generator or the runner.
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { git, root, run } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';
import assert from 'node:assert/strict';

const folder = join(root, '.local/junit-check');
function prepare(id, base, spec, fault, from, to) {
  const repo = join(folder, id);
  const cmd = (...args) => git(repo, ...args).trim();
  assert.equal(cmd('rev-parse', 'HEAD'), base);
  const path = (spec.module ? spec.module + '/' : '') + 'src/main/java/' + spec.type.replaceAll('.', '/') + '.java';
  const src = git(repo, 'show', base + ':' + path);
  assert.equal(src.split(from).length, 2);
  const object = run('git', ['-C', repo, 'hash-object', '-w', '--stdin'], { input: src.replace(from, to) }).trim();
  const env = { ...process.env, GIT_INDEX_FILE: join(folder, id + '.index'),
    GIT_AUTHOR_DATE: '2026-12-15T04:15:00Z', GIT_COMMITTER_DATE: '2026-12-15T04:15:00Z' };
  const index = (...args) => run('git', ['-C', repo, '-c', 'user.name=Local', '-c', 'user.email=study@example.org', ...args], { env }).trim();
  index('read-tree', base);
  index('update-index', '--cacheinfo', '100644,' + object + ',' + path);
  const head = index('commit-tree', index('write-tree'), '-p', base, '-m', 'Inject a local study fault');
  const fixed = index('commit-tree', cmd('rev-parse', base + '^{tree}'), '-p', head, '-m', 'Restore original production tree');
  assert.equal(cmd('diff', '--name-only', base, head), path);
  assert.equal(cmd('diff', '--name-only', base, fixed), '');
  for (const [label, sha] of [['H', head], ['F', fixed]]) index('tag', 'vr-study-' + label, sha);
  const dir = join(folder, id + '-evidence');
  mkdirSync(dir);
  const save = (file, data) => {
    const bytes = JSON.stringify(data, null, 2) + '\n';
    writeFileSync(join(dir, file + '.json'), bytes, { flag: 'wx' });
    return fingerprint(bytes);
  };
  const specHash = save('spec', spec);
  console.log(id, save('protocol', { base, head, fixed, path, fault, specHash, object }));
}

const barcode = [];
for (let i = 0; i < 10; i++) {
  const body = String(i % 2) + '63789' + i;
  const layout = ['1260000345', '1260000345', '1260000345', '1230000045', '1234000005'][i] || '1234500006';
  const data = body[0] + [...layout].map(c => c === '0' ? '0' : body[Number(c)]).join('');
  const sum = [...data].reduce((s, n, k) => s + Number(n) * (k % 2 ? 1 : 3), 0);
  barcode.push(body, body + (10 - sum % 10) % 10);
}
prepare('zxing', 'f0f1a94439db0300ff0c4618f4e0a41aa630aeac', {
  module: 'core', type: 'com.google.zxing.oned.UPCEReader', method: 'convertUPCEtoUPCA', returns: 'String', count: 6,
  concept: 'Expand compressed retail barcode UPC-E into UPC-A, with optional check digit',
  fields: [{ name: 'barcode', type: 'String', values: barcode }],
  requirement: 'UPC-E expansion per GS1 table 5-7, preserve optional check digit',
  expected: '(barcode.charAt(6) <= "2" ? barcode.substring(0,3) + barcode.charAt(6) + "0000" + barcode.substring(3,6) : ' +
    'barcode.charAt(6) == "3" ? barcode.substring(0,4) + "00000" + barcode.substring(4,6) : ' +
    'barcode.charAt(6) == "4" ? barcode.substring(0,5) + "00000" + barcode.charAt(5) : ' +
    'barcode.substring(0,6) + "0000" + barcode.charAt(6)) + barcode.substring(7)'
}, 'Omit one zero in expansion group 4', 'result.append(upceChars, 0, 4);\n        result.append("00000");',
'result.append(upceChars, 0, 4);\n        result.append("0000");');

const prefixes = [['', 0], ['a', 0], ['/', 1], ['~', 2], ['~fox', 5], ['~fox/log', 5], ['~/file', 2], [':bad', -1],
  ['r:folder', 2], ['E:/log', 3], ['log.txt', 0], ['/mnt/x', 1], ['//team/log', 7], ['///log', -1], ['//nas', -1]];
prepare('io', '290d72eda9152d1e11b79d48453908ff3f6b9897', {
  type: 'org.apache.commons.io.FilenameUtils', method: 'getPrefixLength', returns: 'int', count: 6,
  concept: 'Length of a filesystem path prefix including home, drive and network forms',
  fields: [{ name: 'path', type: 'String', values: prefixes.map(([p]) => p) }],
  requirement: 'Prefix length under FilenameUtils published path syntax, including implicit home separator',
  expected: prefixes.slice(0, -1).map(([p,n]) => 'path == ' + JSON.stringify(p) + ' ? ' + n + ' : ').join('') + prefixes.at(-1)[1]
}, 'Omit implicit separator for bare home', "if (ch0 == '~') {\n                return 2;", "if (ch0 == '~') {\n                return 1;");

const primes = new Set(Array.from({ length: 149 }, (_, i) => i + 2));
for (let p = 2; p * p <= 150; p++) for (let k = p * p; k <= 150; k += p) primes.delete(k);
prepare('alg', '31d5018fef31b50ecb7de980a5a920901583c0e0', {
  type: 'com.thealgorithms.maths.Prime.PrimeCheck', method: 'isPrime', returns: 'boolean', count: 6,
  concept: 'Is the given signed integer a prime number?',
  fields: [{ name: 'number', type: 'int', min: -50, max: 150 }],
  requirement: 'Membership in the primes generated independently by the sieve of Eratosthenes',
  expected: [...primes].map(n => 'number == ' + n).join(' || ')
}, 'Lower minimum prime threshold by one', 'n < 2 || n % 2 == 0', 'n < 1 || n % 2 == 0');
