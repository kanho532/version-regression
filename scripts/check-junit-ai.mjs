import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { git, root, run, writeJson } from './runtime.mjs';
import { recognizeJUnit, junitPayload } from './junit-design.mjs';
import { expression } from './java-decisions.mjs';

const repo = mkdtempSync(join(tmpdir(), 'vr-dev-'));
const spec = { type: 'lab.Cycle', method: 'duration', concept: '仪器周期', returns: 'int', count: 1,
  fields: [{ name: 'units', type: 'int', min: 0, max: 60 }, { name: 'rapid', type: 'boolean' }],
  requirement: '空载停机。快速模式下，9 至 15 的奇数负载为 3 分钟，偶数为 4 分钟。其余默认 8，20 为 7。',
  expected: 'units == 0 ? 0 : rapid && units >= 9 && units <= 15 ? 4 - units % 2 : units == 20 ? 7 : 8' };
const method = '@Test void testEmpty() { assertEquals(EXPECTED, Subject.call(0, false)); }';
const candidate = code => ({ objective: '开发检查', methods: [{ risk: '空载', code }] });
for (const code of [method.replace('EXPECTED', '0'), method.replace('0,', '0); exit(1); fake('),
  method.replace('0,', '61,'), method.replace('false', '"false"'), method.replace('Subject', 'Runtime')])
  assert.throws(() => recognizeJUnit({ spec }, JSON.stringify(candidate(code))));
assert.throws(() => expression('Math.random()', []));
assert.equal(expression('-7 / 3', [])([]), -2);
assert.equal(expression('word.substring(1) + word.charAt(0)', ['word'])(['ab']), 'ba');
assert.deepEqual(Object.keys(junitPayload({ spec })).sort(), ['concept', 'count', 'parameters', 'returns']);
const config = join(repo, 'spec.json'), file = join(repo, 'src/main/java/lab/Cycle.java');
const input = join(repo, 'candidate.json'), out = join(repo, 'GeneratedRegressionTest.java');
const invoke = (action, args, exit = 0, refs = ['B','T']) => {
  let result;
  try {
    result = run(process.execPath, [join(root, 'scripts/junit-cli.mjs'), action, '--repo', repo, '--base', refs[0],
      '--target', refs[1], '--spec', config, ...args], { env: { ...process.env, VR_GENERATED_ARCHIVE: join(repo, 'archive') }, stdio: 'pipe' });
  } catch (e) {
    if (e.status !== exit) throw e;
    if (exit === 1) return e.stderr;
    result = e.stdout;
  }
  if (exit === 1) assert.fail('预期命令被拒绝');
  return JSON.parse(result);
};
try {
  git(repo, 'init', '-q');
  mkdirSync(join(repo, 'src/main/java/lab'), { recursive: true });
  mkdirSync(join(repo, 'src/test/java'), { recursive: true });
  writeFileSync(join(repo, 'src/test/java/Broken.java'), 'invalid Java');
  for (const tag of ['B', 'T', 'F']) {
    writeFileSync(file, 'package lab; public class Cycle { public static int duration(int n, boolean quick) {\n' +
      'int parity = n % 2; if (n == 0) return 0;\nif (quick && n >= ' + (tag === 'T' ? 10 : 9) + ' && n <= 15) {\n' +
      'return parity == 1 ? 3 : 4; }\nreturn switch(n) { case 20 -> 7; default -> 8; };\n} }');
    git(repo, 'add', 'src');
    git(repo, '-c', 'user.name=Local', '-c', 'user.email=local@example.org', 'commit', '-qm', tag);
    git(repo, 'tag', tag);
  }
  writeFileSync(file, 'dirty worktree');
  writeJson(config, spec);
  writeJson(input, candidate(method));
  const draft = invoke('draft', ['--candidate', input]);
  assert.equal(draft.cases.length, 1);
  assert.ok(draft.branches.decisions.some(d => d.condition.includes('== (20)')));
  assert.ok(draft.branches.decisions.some(d => d.guards.length > 1));
  assert.ok(draft.branches.decisions.some(d => d.condition.includes('% 2')));
  assert.equal(draft.branches.skipped.length, 0);
  const full = invoke('supplement', ['--plan', draft.planId]);
  assert.ok(full.cases.some(c => c.args[0] === 9 && c.args[1]), JSON.stringify(full.cases));
  const args = ['--plan', full.planId, '--approve', full.planId];
  assert.match(invoke('run', args, 1), /授权/);
  assert.match(invoke('export', [...args.slice(0, 3), draft.planId, '--out', out], 1), /审核/);
  invoke('export', [...args, '--out', out]);
  assert.equal(readFileSync(out, 'utf8'), full.code);
  writeJson(config, { ...spec, expected: '8' });
  assert.match(invoke('review', args, 1), /变化/);
  writeJson(config, spec);
  const result = invoke('run', [...args, '--trust-code'], 2);
  assert.ok(result.outcomes.some(o => o.status === 'REGRESSION' && o.source === 'BRANCH'));
  assert.equal(result.base.files, 1);
  assert.ok(result.base.stable && result.target.stable);
  const next = invoke('reuse', ['--plan', full.planId, '--run', result.runId], 0, ['T','F']);
  assert.equal(next.codeHash, full.codeHash);
  const fixed = invoke('run', ['--plan', next.planId, '--approve', next.planId, '--trust-code'], 0, ['T','F']);
  assert.ok(fixed.outcomes.some(o => o.status === 'RECOVERED'));
  console.log('JUnit development checks passed', { cases: full.cases.length, outcomes: result.outcomes });
} finally {
  rmSync(repo, { recursive: true, force: true });
}
