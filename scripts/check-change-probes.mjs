import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { git, root } from './runtime.mjs';
import { changeHints, changeGaps } from './change-probes.mjs';
import { inspectOpenApi } from './contract-profile.mjs';
import { pageChange } from './page-runner.mjs';

const exec = promisify(execFile);
const query = ['zone', 'hours'].map(name => ({ name, in: 'query', required: true,
  schema: { type: 'integer', minimum: 1, maximum: 20 } }));
const schema = { type: 'object', required: ['charge'], properties: { charge: { type: 'integer', minimum: 0 } } };
const doc = { openapi: '3.0.3', paths: { '/rental': { get: { parameters: query,
  responses: { 200: { content: { 'application/json': { schema } } } } } } } };
const inspect = servers => inspectOpenApi(JSON.stringify({ ...doc, servers }), 'a'.repeat(40), 'openapi.json');
for (const servers of [[{ url: '/v3' }], [{ url: '/' }, { url: '/elsewhere' }]]) {
  const profile = inspect(servers);
  assert.equal(profile.operations.length, 0);
  assert.match(profile.skipped[0].reason, /servers/);
}
const profile = inspect([{ url: '/' }]);
assert.equal(profile.operations.length, 1);
const probes = (before, after) => changeHints(profile, [before, after]).probes;
assert.deepEqual(probes('', '/* zone === 12 */ "hours === 9"; zone === 100;'), []);
assert.deepEqual(probes('zone === 12', 'zone === 12'), []);
assert.equal(probes('zone === 12', '')[0].side, 'BASE');
assert.deepEqual(probes('', 'zone >= 20').map(p => p.input.zone), [20, 19]);
assert.deepEqual(probes('', '4 > hours').map(p => p.input.hours), [4, 3, 5]);
assert.equal(probes('hours === 11 ? 1 : 0', 'hours === 11 ? 3 : 0')[0].input.hours, 11);
const page = { source: 'PAGE', operations: [{ query: [{ name: 'km', type: 'integer', minimum: -20, maximum: 20 }] }] };
assert.deepEqual(changeHints(page, ['', '<script>const x=Number(e.target.elements.km.value); x === -13;</script>'])
  .probes[0].input, { km: -13 });
const pass = { actual: '0', status: 'PASS' }, fail = { actual: '1', status: 'FAIL' };
assert.equal(pageChange({ base: pass, baseRepeat: fail, target: fail, repeat: fail }), 'UNSTABLE');
assert.equal(pageChange({ base: fail, baseRepeat: fail, target: pass, repeat: fail }), 'UNSTABLE');

const repo = await mkdtemp(join(tmpdir(), 'change-probes-'));
const env = { ...process.env, VR_GENERATED_ARCHIVE: join(repo, 'archive') };
const api = createServer((req, res) => {
  const q = new URL(req.url, 'http://localhost').searchParams;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ charge: 5 * Number(q.get('hours')) + Number(q.get('zone')) }));
});
const cli = (script, args) => exec(process.execPath, ['scripts/' + script + '.mjs', ...args],
  { cwd: root, windowsHide: true, env, timeout: 120000 });
async function command(action, ...args) {
  const call = cli('http-pair-cli', [action, '--repo', repo, '--base', 'b', '--target', 't',
    '--entry', 'rental.mjs', '--exact', join(repo, 'rules.json'), ...args]);
  const result = await call.catch(e => { if (e.code === 2) return e; throw e; });
  return JSON.parse(result.stdout);
}
try {
  git(repo, 'init', '-q');
  await writeFile(join(repo, 'openapi.json'), JSON.stringify(doc));
  for (const tag of ['b', 't']) {
    await writeFile(join(repo, 'rental.mjs'), [
      'export default function rental(req,res) {',
      ' const p = new URL(req.url,"http://localhost").searchParams;',
      ' const z = Number(p.get("zone")), h = +p.get("hours");',
      ' res.setHeader("Content-Type","application/json");',
      ' const extra = ' + (tag === 'b' ? '0' : 'z === 16 && h === 9 ? 3 : 0') + ';',
      ' res.end(JSON.stringify({charge:z+5*h+extra}));',
      '}'
    ].join('\n'));
    git(repo, 'add', 'rental.mjs', 'openapi.json');
    git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--no-gpg-sign', '-qm', tag);
    git(repo, 'tag', tag);
  }
  const candidate = join(repo, 'candidate.json');
  await writeFile(candidate, JSON.stringify({ objective: 'Rental', cases: [{
    id: 'TC-CHANGE-1', operation: 0, input: { zone: 1, hours: 1 }, kind: 'boundary',
    title: 'Untrusted text', risk: 'example', priority: 'P1' }] }));
  await writeFile(join(repo, 'rules.json'), JSON.stringify({ rules: [{ path: '/rental', id: 'PRICE',
    field: 'charge', constant: 0, coefficients: { zone: 1, hours: 5 } }] }));
  const original = await command('draft', '--candidate', candidate);
  const run = (id, approved = id) => command('run', '--plan', id, '--approve', approved, '--trust-code');
  assert.equal((await run(original.planId)).rows[0].change, 'STILL_PASSING');
  const next = await command('changes', '--plan', original.planId);
  assert.equal(next.parentPlanId, original.planId);
  assert.deepEqual(next.manifest[0], original.manifest[0]);
  assert.equal(changeGaps(next).missing, 0);
  await assert.rejects(run(next.planId, original.planId), /approve/);
  const result = await run(next.planId);
  const hit = result.rows.filter(row => row.change === 'NEW_FAILURE');
  assert.equal(hit.length, 1);
  assert.deepEqual([hit[0].base, hit[0].baseRepeat, hit[0].target, hit[0].repeat]
    .map(s => s.checks.at(-1).observed), [61, 61, 64, 64]);
  const file = join(repo, 'rental.test.mjs');
  const args = ['--kind', 'contract', '--plan', next.planId, '--run', result.runId, '--out', file];
  await cli('test-code', args);
  await assert.rejects(cli('test-code', args), /EEXIST/);
  assert.doesNotMatch(await readFile(file, 'utf8'), /Untrusted text|function rental/);
  api.listen(0, '127.0.0.1');
  await once(api, 'listening');
  const { stdout } = await exec(process.execPath, ['--test', file], { windowsHide: true,
    env: { ...env, VR_TEST_PORT: String(api.address().port) } });
  assert.match(stdout, /# fail 0/);
  console.log('Verified local branch probes, approval renewal, regression detection and exported tests.');
} finally {
  api.close();
  await rm(repo, { recursive: true, force: true });
}
