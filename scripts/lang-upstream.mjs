import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { root, git, java, javac, run, writeJson } from './runtime.mjs';

const id = process.argv[2];
assert.match(id, /^lang-[A-Za-z0-9]{6}$/);
const batch = join(root, '.local/experiments', id);
const repo = resolve(process.argv[3] ?? join(root, '.local/commons-lang'));
const dir = mkdtempSync(join(batch, 'upstream-'));
console.log(dir);
async function tool(path, digest) {
  const file = join(root, '.local/tools', path.split('/').at(-1));
  let bytes;
  if (existsSync(file)) bytes = readFileSync(file);
  else {
    const response = await fetch('https://repo.maven.apache.org/maven2/' + path, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw Error('Download failed ' + response.status);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  assert.equal(createHash('sha256').update(bytes).digest('hex'), digest);
  if (!existsSync(file)) writeFileSync(file, bytes, { flag: 'wx' });
  return file;
}
const junit = await tool('org/junit/platform/junit-platform-console-standalone/1.12.2/junit-platform-console-standalone-1.12.2.jar',
  '329bd10288875a74d04c9ca6b7c9889c265ddf87b21a9ea42a7f7392f391472a');
const pioneer = await tool('org/junit-pioneer/junit-pioneer/2.3.0/junit-pioneer-2.3.0.jar',
  '8b09db32c8cf5b2112a00262411ccd4ef6ca3bae695a0015ecad4def23dea9fd');
const checks = {
  'LANG-1848': ['ClassUtilsTest', 'testGetClassNormalizesPrimitiveNames'],
  'LANG-1844': ['text.StrBuilderTest', 'testAsReader'],
  'LANG-1849': ['ValidateTest', 'shouldReportIndexOfNullElementAfterNonNullElements']
};
const results = [];
const manifest = JSON.parse(readFileSync(join(root, 'fixtures/commons-lang/execution.json')));
for (const { target: issue, baseSha, targetSha } of JSON.parse(readFileSync(join(batch, 'execution.json')))) {
  assert.equal(manifest[results.length].targetSha, targetSha);
  const [name, method] = checks[issue];
  assert.match(targetSha, /^[a-f0-9]{40}$/);
  assert.equal(git(repo, 'rev-parse', targetSha + '^').trim(), baseSha);
  const cwd = mkdtempSync(join(dir, issue + '-'));
  git(repo, 'archive', '--format=tar', '--output=' + join(cwd, 'tests.tar'), targetSha, 'src/test/java');
  run('tar', ['-xf', 'tests.tar'], { cwd });
  const suite = 'org.apache.commons.lang3.' + name;
  const classes = sha => join(batch, sha, 'classes');
  run(javac, ['-proc:none', '-encoding', 'UTF-8', '-cp', [classes(targetSha), junit, pioneer].join(delimiter),
    '-sourcepath', 'src/test/java', '-d', 'tests', 'src/test/java/' + suite.replaceAll('.', '/') + '.java'], { cwd });
  const runs = [];
  for (const sha of [baseSha, targetSha]) {
    let output;
    try {
      output = run(java, ['-Duser.language=en', '-Duser.country=US', '-jar', junit, 'execute',
        '--disable-ansi-colors', '--details=summary', '--fail-if-no-tests', '--reports-dir', sha,
        '-cp', ['tests', classes(sha), pioneer].join(delimiter), '-c', suite], { cwd });
    } catch (error) {
      if (error.status !== 1) throw error;
      output = error.stdout;
    }
    writeFileSync(join(cwd, sha + '.log'), output);
    const count = key => Number(output.match(new RegExp('(\\d+) tests? ' + key))?.[1]);
    const row = { sha, started: count('started'), passed: count('successful'), failed: count('failed'),
      skipped: count('skipped'), aborted: count('aborted') };
    const xml = readFileSync(join(cwd, sha, 'TEST-junit-jupiter.xml'), 'utf8');
    const records = [...xml.matchAll(/<testcase\s[\s\S]*?<\/testcase>/g)].map(([text]) => ({
      id: text.match(/^unique-id: (.+)$/m)?.[1].trim(), failed: /<(failure|error)[\s>]/.test(text)
    }));
    const ids = records.map(r => r.id).sort();
    assert.ok(ids.every(id => id?.startsWith('[engine:junit-jupiter]')));
    assert.equal(new Set(ids).size, row.started);
    assert.equal(ids.length, row.started);
    assert.equal(row.skipped, 0);
    row.testSetHash = createHash('sha256').update(JSON.stringify(ids)).digest('hex');
    row.failedIds = records.filter(r => r.failed).map(r => r.id).sort();
    assert.equal(row.failedIds.length, row.failed);
    assert.ok(row.failedIds.every(id => id.includes(':' + method + '(')));
    console.log(issue, row.started, row.failed);
    runs.push(row);
    if (row.failed) console.log(output.slice(0, 450));
    assert.equal(row.started, row.passed + row.failed);
    assert.ok(row.started > 0);
    assert.equal(row.aborted, 0);
    if (sha === baseSha) assert.ok(row.failed > 0 && output.includes(method));
    else assert.equal(row.failed, 0);
  }
  assert.equal(runs[0].started, runs[1].started);
  assert.equal(runs[0].testSetHash, runs[1].testSetHash);
  results.push({ issue, suite, method, runs });
}
assert.equal(results.length, 3);
writeJson(join(dir, 'results.json'), results);
