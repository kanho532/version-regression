import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, root, java, javac, run, writeJson } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';
import { jupiterEvidence } from './jupiter-evidence.mjs';
import { subjects, digest } from './scalar-protocol.mjs';
import { suite, checkRound, junitHash, score } from './scalar-evidence.mjs';

const junit = join(root, '.local/tools/junit-platform-console-standalone-1.12.2.jar');
assert.equal(fingerprint(readFileSync(junit)), junitHash);
const local = join(root, '.local/scalar-study');
mkdirSync(local, { recursive: true });
const archive = mkdtempSync(join(local, 'run-'));
console.log('Evidence:', archive);
const study = { junitHash, compiler: run(javac, ['-version']).trim(), projects: {} };

// Model text never enters the Java template. Names, calls and expected values are generated locally.
function template(subject, cases) {
  const methods = cases.map(({ name, value, expected }) =>
    '    @Test void ' + name + '() { verify("' + name + '", ' + value + ', "' + expected + '"); }');
  return [
    'import org.junit.jupiter.api.Test;',
    'import org.junit.jupiter.api.Assertions;',
    'public class ScalarSuite {',
    ...methods,
    '    static void verify(String name, int input, String expected) {',
    '        String actual;',
    '        try {',
    '            actual = String.valueOf(' + subject.type + '.' + subject.method + '(input));',
    '        } catch (IllegalArgumentException e) {',
    '            actual = "THREW_" + e.getClass().getSimpleName();',
    '        }',
    '        System.out.println("OBS:" + name + ":" + actual);',
    '        Assertions.assertEquals(expected, actual);',
    '    }',
    '}'
  ].join('\n');
}

function execute(cwd, classes, dir, cases) {
  mkdirSync(dir);
  let output, exit = 0;
  const start = Date.now();
  try {
    output = run(java, ['-Duser.language=en', '-Duser.country=US', '-jar', junit, 'execute',
      '--disable-ansi-colors', '--details=summary', '--fail-if-no-tests', '--reports-dir', dir,
      '-cp', classes, '-c', 'ScalarSuite'], { cwd });
  } catch (error) {
    if (error.status !== 1) throw error;
    exit = 1;
    output = error.stdout;
  }
  writeFileSync(join(dir, 'console.log'), output);
  const xml = readFileSync(join(dir, 'TEST-junit-jupiter.xml'), 'utf8');
  assert.match(xml, /<testsuite\b[^>]*\berrors="0"/);
  const rows = [...output.matchAll(/^OBS:(\w+):([^\r\n]+)$/gm)];
  assert.equal(rows.length, cases.length);
  const actual = Object.fromEntries(rows.map(([, name, value]) => [name, value]));
  const round = { ...jupiterEvidence(xml, 'ScalarSuite'), actual, exit, xmlHash: fingerprint(xml), ms: Date.now() - start };
  checkRound(cases, round);
  return round;
}

for (const key of Object.keys(subjects)) {
  const { cases, record, subject } = suite(key);
  const repo = join(root, '.local', 'holdout-' + key);
  const cmd = (...args) => git(repo, '--no-replace-objects', ...args);
  assert.equal(cmd('rev-parse', 'HEAD').trim(), subject.sha);
  const cwd = mkdtempSync(join(local, 'build-'));
  try {
    cmd('archive', '--format=tar', '--output=' + join(cwd, 'source.tar'), subject.sha, subject.sourceRoot);
    run('tar', ['-xf', 'source.tar'], { cwd });
    const path = record.inventory.path;
    const original = cmd('cat-file', 'blob', subject.sha + ':' + path);
    const source = join(cwd, path);
    assert.equal(readFileSync(source, 'utf8').replaceAll('\r\n', '\n'), original.replaceAll('\r\n', '\n'));
    const code = template(subject, cases);
    writeFileSync(join(cwd, 'ScalarSuite.java'), code);
    writeFileSync(join(archive, key + '.java'), code);
    const versions = {};
    study.projects[key] = { planHash: digest(record), templateHash: fingerprint(code), tests: cases, versions };
    for (const [id, from, to] of [['base'], ...subject.faults]) {
      if (from) assert.equal(original.split(from).length, 2);
      const version = from ? original.replace(from, to) : original;
      writeFileSync(source, version);
      const classes = 'classes-' + id;
      run(javac, ['-proc:none', '-encoding', 'UTF-8', '-cp', junit, '-sourcepath', subject.sourceRoot,
        '-d', classes, 'ScalarSuite.java'], { cwd });
      const rounds = [1, 2].map(i => execute(cwd, classes, join(archive, key + '-' + id + '-' + i), cases));
      versions[id] = { sourceHash: fingerprint(version), rounds };
      console.log(key, id, 'failed assertions:', ...rounds.map(r => r.failed));
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
study.summary = score(study);
writeJson(join(archive, 'results.json'), study);
console.log(study.summary);
