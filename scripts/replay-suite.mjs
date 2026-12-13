import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { jupiterEvidence } from './jupiter-evidence.mjs';
import { root, git, java, javac, run, writeJson } from './runtime.mjs';

export function replaySuite(repo, dir, base, target, suite) {
  const junit = join(root, '.local/tools/junit-platform-console-standalone-1.12.2.jar');
  assert.equal(createHash('sha256').update(readFileSync(junit)).digest('hex'),
    '329bd10288875a74d04c9ca6b7c9889c265ddf87b21a9ea42a7f7392f391472a');
  const pioneer = join(root, '.local/tools/junit-pioneer-2.3.0.jar');
  assert.equal(createHash('sha256').update(readFileSync(pioneer)).digest('hex'),
    '8b09db32c8cf5b2112a00262411ccd4ef6ca3bae695a0015ecad4def23dea9fd');
  function extract(cwd, sha, path) {
    git(repo, 'archive', '--format=tar', '--output=' + join(cwd, 'source.tar'), sha, path);
    run('tar', ['-xf', 'source.tar'], { cwd });
  }
  const classes = sha => join(dir, sha, 'classes');
  for (const sha of [base, target]) {
    const cwd = join(dir, sha);
    mkdirSync(cwd);
    extract(cwd, sha, 'src/main/java');
    const sources = git(repo, 'ls-tree', '-r', '--name-only', sha, 'src/main/java')
      .trim().split(/\r?\n/).filter(p => p.endsWith('.java'));
    writeFileSync(join(cwd, 'sources.txt'), sources.map(p => '"' + p + '"').join('\n'));
    run(javac, ['-proc:none', '-encoding', 'UTF-8', '-d', 'classes', '@sources.txt'], { cwd, timeout: 180000 });
  }
  function pair(testSha) {
    const dir = join(matrix, testSha);
    mkdirSync(dir, { recursive: true });
    extract(dir, testSha, 'src/test/java');
    run(javac, ['-proc:none', '-encoding', 'UTF-8', '-cp', [classes(testSha), junit, pioneer].join(delimiter),
      '-sourcepath', 'src/test/java', '-d', 'tests', 'src/test/java/' + suite.replaceAll('.', '/') + '.java'], { cwd: dir });
    const testPath = 'src/test/java/' + suite.replaceAll('.', '/') + '.java';
    const sourceHash = createHash('sha256').update(readFileSync(join(dir, testPath))).digest('hex');
    const runs = [base, target].map(sha => {
      mkdirSync(join(dir, sha));
      let output;
      try {
        output = run(java, ['-Duser.language=en', '-Duser.country=US', '-jar', junit, 'execute',
          '--disable-ansi-colors', '--details=summary', '--fail-if-no-tests', '--reports-dir', sha,
          '-cp', ['tests', classes(sha), pioneer].join(delimiter), '-c', suite], { cwd: dir });
      } catch (error) {
        if (error.status !== 1 || sha !== base) throw error;
        output = error.stdout;
      }
      writeFileSync(join(dir, sha, 'console.log'), output);
      const xml = readFileSync(join(dir, sha, 'TEST-junit-jupiter.xml'), 'utf8');
      const evidence = jupiterEvidence(xml, suite);
      assert.match(xml, /errors="0"/);
      assert.equal(evidence.failed, Number(output.match(/(\d+) tests? failed/)?.[1]));
      assert.equal(evidence.started - evidence.failed, Number(output.match(/(\d+) tests? successful/)?.[1]));
      console.log(testSha, sha, evidence.started, evidence.failed);
      return { sha, ...evidence };
    });
    assert.equal(runs[0].testSetHash, runs[1].testSetHash);
    writeJson(join(dir, 'runs.json'), runs);
    return { testSha, sourceHash, runs };
  }
  const matrix = join(dir, 'matrix');
  const result = [pair(base), pair(target)];
  writeJson(join(dir, 'matrix.json'), result);
  return result;
}
