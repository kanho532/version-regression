import './freeze-business-junit.mjs';
import { delimiter, join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { root, git, run, java, javac } from './runtime.mjs';
import { jupiterEvidence } from './jupiter-evidence.mjs';
import { libraries } from './junit-libraries.mjs';
import { parseReport } from './surefire.mjs';
import { fingerprint } from './plan-format.mjs';

// Independent, post-study compilation of the exact exported Java file with
// the project's declared dependencies. Does not alter the workbench classpath.
const dir = join(root, '.local/business-junit-v2');
const folder = join(dir, 'validator-evidence');
const repo = join(dir, 'validator');
const jars = {
  'commons-collections-3.2.2.jar': 'eeeae917917144a68a741d4c0dff66aa5c5c5fd85593ff217bced3fc8ca783b8',
  'commons-beanutils-1.11.0.jar': '9e44ba68ec9a3f21286fa2a8bbb003b735c0f69101bb43144b79f4f8aaa74709',
  'commons-digester-2.1.jar': 'e0b2b980a84fc6533c5ce291f1917b32c507f62bcad64198fff44368c2196a3d',
  'commons-logging-1.4.0.jar': 'd175dbd751dd782a63bde28c7a039520e971f25e84b79c19b8435edc3603e0dc'
};
const deps = Object.entries(jars).map(([name, hash]) => {
  const file = join(dir, 'export-deps', name);
  assert.equal(fingerprint(readFileSync(file)), hash);
  return file;
});
const { junit } = libraries();
const protocol = JSON.parse(readFileSync(join(folder, 'protocol.json')));
const draft = JSON.parse(readFileSync(join(folder, 'draft.json')));
const code = readFileSync(join(folder, 'GeneratedRegressionTest.java'));
assert.equal(fingerprint(code), draft.codeHash);
const records = [];
for (const sha of [protocol.base, protocol.target, protocol.fixed]) {
  const cwd = mkdtempSync(join(tmpdir(), 'export-'));
  try {
    const tree = sha + ':src/main/java';
    const files = git(repo, 'ls-tree', '-r', '-z', tree).split('\0').filter(Boolean);
    assert.ok(files.every(line => /^100(?:644|755) blob [a-f0-9]+\t(?:[\w$-]+\/)*[\w$.-]+$/.test(line) && !line.includes('..')));
    const opts = { cwd, stdio: 'pipe', env: Object.fromEntries(Object.entries(process.env)
      .filter(([k]) => /^(path|systemroot|java_home|temp|tmp|lang)$/i.test(k))) };
    mkdirSync(join(cwd, 'src'));
    run('git', ['-C', repo, 'archive', '--format=tar', '--output=' + join(cwd, 'production.tar'), tree], opts);
    run('tar', ['-xf', 'production.tar', '-C', 'src'], opts);
    writeFileSync(join(cwd, 'GeneratedRegressionTest.java'), code);
    run(javac, ['-proc:none', '-encoding', 'UTF-8', '-sourcepath', 'src', '-classpath', [junit, ...deps].join(delimiter),
      '-d', 'classes', 'GeneratedRegressionTest.java'], opts);
    const rounds = [1,2].map(i => {
      let exit = 0;
      try {
        run(java, ['-Duser.language=en', '-cp', ['classes', junit, ...deps].join(delimiter),
          'org.junit.platform.console.ConsoleLauncher', 'execute', '-e', 'junit-jupiter', '-c', 'GeneratedRegressionTest',
          '--reports-dir', 'report' + i, '--fail-if-no-tests', '--details=summary'], opts);
      } catch (error) { if (error.status !== 1) throw error; exit = 1; }
      const xml = readFileSync(join(cwd, 'report' + i, 'TEST-junit-jupiter.xml'), 'utf8');
      const proof = jupiterEvidence(xml, 'GeneratedRegressionTest');
      const rows = parseReport(xml).sort((a,b) => a.test.localeCompare(b.test));
      assert.equal(exit, Number(proof.failed > 0));
      assert.deepEqual(rows.map(r => r.test).sort(), draft.cases.map(c => 'GeneratedRegressionTest#' + c.name + '()').sort());
      return { xmlHash: fingerprint(xml), ...proof, rows };
    });
    assert.deepEqual(rounds[0].rows, rounds[1].rows);
    console.log(sha, rounds[0].started, rounds[0].failed, rounds[0].rows.filter(r => r.status !== 'PASS'));
    records.push({ sha, rounds });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
writeFileSync(join(folder, 'external.json'), JSON.stringify({ jars, codeHash: draft.codeHash, records }, null, 2), { flag: 'wx' });
