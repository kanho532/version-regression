import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, root } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';
import { PlanStore } from './plans.mjs';

const exec = promisify(execFile);
const live = process.argv.includes('--allow-remote');
const repo = await mkdtemp(join(tmpdir(), 'page-pair-'));
const archive = join(repo, 'archive');
const path = join(repo, 'quote.html');
const ruleFile = join(repo, 'rules.json');
const candidate = join(repo, 'candidate.json');
const rule = { id: 'DELIVERY-4', form: 'quote', output: 'amount', constant: 10, coefficients: { boxes: 3 } };
async function commit(label, formula, max = 8) {
  await writeFile(path, `<!doctype html><html lang="zh"><meta charset="utf-8">
    <title>配送费</title><form id="quote"><label>箱数<input type="number" name="boxes" min="1" max="${max}"></label>
    <button id="calculate" type="submit">计算</button><output id="amount"></output></form>
    <script>
      // PRIVATE-EXAMPLE
      document.querySelector('form').onsubmit = event => {
        event.preventDefault();
        const n = Number(event.target.elements.boxes.value);
        document.querySelector('output').textContent = String(${formula});
      };
    </script></html>`);
  git(repo, 'add', 'quote.html');
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=local@example.invalid', '-c', 'commit.gpgsign=false',
    'commit', '-qm', label);
  git(repo, 'tag', label);
}
async function cli(action, args, base = 'base', target = 'bug') {
  try {
    const result = await exec(process.execPath, ['scripts/page-cli.mjs', action,
      '--repo', repo, '--file', 'quote.html', '--base', base, '--target', target, ...args],
    { cwd: root, timeout: 220000, windowsHide: true, env: { ...process.env, VR_GENERATED_ARCHIVE: archive } });
    return JSON.parse(result.stdout);
  } catch (error) {
    if (error.code === 2 && error.stdout) return { ...JSON.parse(error.stdout), exit: 2 };
    throw error;
  }
}
try {
  git(repo, 'init', '-q');
  await commit('base', '10 + n * 3');
  await commit('bug', '10 + n * 3 + (n === 8 ? 1 : 0)');
  await commit('fixed', 'n * 3 + 10');
  await commit('changed', 'n * 3 + 10', 9);
  await writeFile(path, '<p>uncommitted</p>');
  const cases = [3, 8].map((boxes, i) => ({ id: 'TC-' + i, title: '配送 ' + boxes, risk: '配送费计价',
    operation: 0, kind: i ? 'boundary' : 'normal', priority: 'P1', input: { boxes } }));
  await writeFile(candidate, JSON.stringify({ objective: '配送计价', cases }));
  await writeFile(ruleFile, JSON.stringify({ rules: [rule] }));
  const rules = ['--rules', ruleFile];
  const local = [...rules, '--candidate', candidate];
  await assert.rejects(cli('inspect', rules, 'base', 'base^{commit}'), /两个不同的提交/);
  const none = await cli('inspect', []);
  assert.equal(none.profile.candidates.base[0].form, 'quote');
  assert.equal(none.profile.operations.length, 0);
  const changed = await cli('inspect', rules, 'base', 'changed');
  assert.equal(changed.profile.operations.length, 0);
  assert.equal(none.candidateSchema, false);
  assert.equal((await cli('check', ['--candidate', candidate])).exit, 2);
  const preview = await cli('inspect', rules);
  assert.equal(preview.candidateSchema.properties.cases.items.oneOf[0].properties.input.properties.boxes.maximum, 8);
  const checked = await cli('check', local);
  assert.equal(checked.valid, true);
  assert.equal(checked.manifest.length, cases.length);
  assert.equal(preview.modelPayload[0].query[0].maximum, 8);
  assert.doesNotMatch(JSON.stringify(preview.modelPayload), /PRIVATE|DELIVERY|constant|coefficients|\.html/);
  const draft = await cli('draft', live ? [...rules, '--deepseek', '--allow-remote'] : local);
  assert.equal(draft.manifest[0].steps[1].action, 'click');
  const run = await cli('run', [...rules, '--approve', draft.planId]);
  assert.equal(run.exit, 2, JSON.stringify(run.results));
  const failure = run.results.find(row => row.change === 'NEW_FAILURE');
  assert.ok(failure, JSON.stringify(run.results));
  assert.deepEqual([failure.expected, failure.base.actual, failure.target.actual, failure.repeat.actual], ['34', '34', '35', '35']);
  const attempts = [failure.base, failure.baseRepeat, failure.target, failure.repeat];
  assert.equal(new Set(attempts.map(s => s.attemptId)).size, 4);
  for (const row of attempts) {
    assert.equal(row.cleanup, 'CLOSED');
    const png = await readFile(join(archive, 'page-evidence', row.evidence));
    assert.equal(fingerprint(png) + '.png', row.evidence);
  }
  const archived = new PlanStore(join(archive, 'page-runs')).read(run.runId);
  assert.deepEqual(archived.result.results, run.results);
  console.log(JSON.stringify({ model: draft.model ?? draft.source, usage: draft.usage,
    attempts: draft.attempts?.length, count: run.results.length, failure: failure.change, runId: run.runId }));
  const repair = await cli('draft', local, 'bug', 'fixed');
  const repaired = await cli('run', [...rules, '--approve', repair.planId], 'bug', 'fixed');
  assert.deepEqual(repaired.results.map(r => r.change), ['STILL_PASSING', 'FIXED']);
  await writeFile(ruleFile, JSON.stringify({ rules: [{ ...rule, constant: 11 }] }));
  await assert.rejects(cli('run', [...rules, '--approve', draft.planId]), /重新审核/);
  console.log('Verified browser discovery, rule gaps, Git isolation, repeat, repair, evidence and stale plan rejection.');
} finally {
  await rm(repo, { recursive: true, force: true });
}
