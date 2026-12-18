import './freeze-business-junit.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { git, run, root } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';

const folder = join(root, '.local/business-junit-v2');
const entries = [];
const supplemental = process.argv[2] === '--supplemental';
function save(path, value) {
  const raw = JSON.stringify(value, null, 2) + '\n';
  writeFileSync(path, raw, { flag: 'wx' });
  return fingerprint(raw);
}
function prepare(projectId, base, spec, fault, from, to, fileType = spec.type) {
  const repo = join(folder, projectId);
  const cmd = (...args) => git(repo, ...args).trim();
  assert.equal(cmd('rev-parse', 'HEAD'), base);
  const path = (spec.module ? spec.module + '/' : '') + 'src/main/java/' + fileType.replaceAll('.', '/') + '.java';
  const src = git(repo, 'show', base + ':' + path);
  assert.equal(src.split(from).length, 2);
  const object = run('git', ['-C', repo, 'hash-object', '-w', '--stdin'], { input: src.replace(from, to) }).trim();
  const stamp = supplemental ? '2026-12-15T09:01:00Z' : '2026-12-15T04:38:00Z';
  const env = { ...process.env, GIT_INDEX_FILE: join(folder, projectId + '.index'),
    GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp };
  const index = (...args) => run('git', ['-C', repo, '-c', 'user.name=Local', '-c', 'user.email=study@example.org', ...args], { env }).trim();
  index('read-tree', base);
  index('update-index', '--cacheinfo', '100644,' + object + ',' + path);
  const target = index('commit-tree', index('write-tree'), '-p', base, '-m', 'Introduce a single contract change');
  const fixed = index('commit-tree', cmd('rev-parse', base + '^{tree}'), '-p', target, '-m', 'Restore initial tree');
  assert.equal(cmd('diff', '--name-only', base, target), path);
  assert.equal(cmd('diff', '--name-only', base, fixed), '');
  for (const [label, sha] of [['H', target], ['F', fixed]]) index('tag', 'business-' + label, sha);
  const dir = join(folder, projectId + '-evidence');
  mkdirSync(dir);
  const inputHash = save(join(dir, 'input.json'), { projectId, base, target, spec });
  console.log(projectId, save(join(dir, 'protocol.json'), { projectId, base, target, fixed, path, fault, inputHash, object }));
  entries.push({ id: projectId, repo, catalog: 'fixtures/empty-catalog.json' });
}

if (!supplemental) {
prepare('spring', '59fdb257403b4aea13c254bfbbe6fca7794483b8', {
  type: 'com.example.testingweb.GreetingController', module: 'complete', mode: 'SPRING', method: 'greeting',
  beans: ['com.example.testingweb.GreetingService'], fields: [], count: 1, returns: 'String',
  concept: 'Welcome text provided by a dependency; no input arguments',
  requirement: 'The greeting contract is the exact text Hello, World including punctuation and space.',
  expected: '"Hello, World"'
}, 'Omit comma in injected greeting service', '"Hello, World"', '"Hello World"', 'com.example.testingweb.GreetingService');

const int = (name, min, max) => ({ type: 'int', name, min, max });
const fraction = (a, b) => ({ type: 'org.apache.commons.math3.fraction.Fraction',
  create: [a, b], properties: ['numerator', 'denominator'] });
prepare('math', '16abfe5de688cc52fb0396e0609cb33044b15653', {
  type: 'org.apache.commons.math3.fraction.Fraction', mode: 'INSTANCE', method: 'compareTo',
  receiver: fraction('leftNumerator', 'leftDenominator'), args: [fraction('rightNumerator','rightDenominator')],
  fields: [int('leftNumerator', -12, 12), int('leftDenominator', 1, 12),
    int('rightNumerator', -12, 12), int('rightDenominator', 1, 12)],
  count: 6, returns: 'int', concept: 'Natural ordering of two signed rational numbers with positive denominators',
  requirement: 'The sign of the rational difference as -1, 0 or 1.',
  expected: 'Math.max(-1, Math.min(1, leftNumerator * rightDenominator - rightNumerator * leftDenominator))'
}, 'Treat equality as a strictly smaller rational', '(nOd < dOn) ? -1', '(nOd <= dOn) ? -1');

prepare('validator', '63bb9d1e1eef0efccd5f093c4e97d3abbeafabdc', {
  type: 'org.apache.commons.validator.routines.IntegerValidator', mode: 'INSTANCE', method: 'isInRange',
  fields: [int('quantity', 0, 120), int('lowerLimit', 1, 40), int('upperLimit', 60, 119)],
  count: 6, returns: 'boolean', concept: 'Determine whether a quantity is within an inclusive allowed range',
  requirement: 'A closed interval contains both endpoints. The product of the signed differences must be nonpositive.',
  expected: '(quantity - lowerLimit) * (quantity - upperLimit) <= 0'
}, 'Exclude upper bound of closed interval', 'value >= min && value <= max', 'value >= min && value < max');
save(join(folder, 'registry.json'), entries);
} else {
  assert.equal(fingerprint(readFileSync(join(root, 'BUSINESS_JUNIT_SUPPLEMENT.md'))),
    'f8e51a86c55cc62e3861f6974097ac16ce8036204ca2e6eb4bd8a47806edac68');
  prepare('config', 'd88a2b721bda3798a6a934987157498e66da06c5', {
    module: 'complete/library', type: 'com.example.multimodule.service.MyService', mode: 'SPRING', method: 'message',
    beans: [{ type: 'com.example.multimodule.service.ServiceProperties', set: [{ property: 'message', value: 'welcome' }] }],
    fields: [{ name: 'welcome', type: 'String', values: ['', ' ', 'welcome', 'Welcome', 'A-100', '  padded  ', 'Test!'] }],
    args: [], returns: 'String', concept: 'Return the exact configured welcome message from a settings object', count: 6,
    requirement: 'The returned string must preserve the configured text verbatim.', expected: 'welcome'
  }, 'Convert configured message to uppercase', 'return this.serviceProperties.getMessage();',
  'return this.serviceProperties.getMessage().toUpperCase(java.util.Locale.ROOT);');
  const keys = ['Az', '09', '  ', 'Q?', '~!', 'pu'];
  const bits = s => [...s].map(ch => '1' + ch.charCodeAt(0).toString(2).padStart(16, '0')).join('');
  const rows = keys.map(k => 'key == "' + k + '" ? "' + bits(k) + '" : ').join('');
  prepare('collections', '634fbbb798ca6937f6288ada71428ede5b1a11dc', {
    type: 'org.apache.commons.collections4.trie.analyzer.StringKeyAnalyzer', mode: 'INSTANCE', method: 'isBitSet',
    fields: [{ name: 'key', type: 'String', values: keys }, { name: 'position', type: 'int', min: 0, max: 33 },
      { name: 'limit', type: 'int', min: 0, max: 34 }],
    returns: 'boolean', concept: 'Read a position in a two-character key, with a 17-bit representation per character and an exclusive length limit',
    count: 6, requirement: 'Each UTF-16 unit has a leading presence bit and 16 data bits, MSB first. Outside the allowed prefix no bit is set.',
    expected: 'position < limit && (' + rows + '""' + ').charAt(position) == "1"'
  }, 'Include first position outside allowed prefix', 'key == null || bitIndex >= lengthInBits', 'key == null || bitIndex > lengthInBits');
  save(join(folder, 'supplemental-registry.json'), entries);
}
