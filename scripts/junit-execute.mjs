import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { git, run, root, java, javac } from './runtime.mjs';
import { jupiterEvidence } from './jupiter-evidence.mjs';
import { parseReport } from './surefire.mjs';
import { fingerprint } from './plan-format.mjs';

const suite = 'GeneratedRegressionTest';
const jar = join(root, '.local/tools/junit-platform-console-standalone-1.12.2.jar');
const jarHash = '329bd10288875a74d04c9ca6b7c9889c265ddf87b21a9ea42a7f7392f391472a';
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  /^(Path|SystemRoot|JAVA_HOME|TEMP|TMP|HOME|LANG)$/i.test(k)));

// Read regular production Java blobs directly. Never run checkout filters, project
// build scripts, annotation processors or the target repository's test suite.
function materialize(repo, version, folder, profile) {
  const files = new Map(), paths = new Set();
  for (const line of git(repo, '--no-replace-objects', 'ls-tree', '-r', '-z', version.tree).split('\0')) {
    if (!line.endsWith('.java') || line.endsWith('/module-info.java') || line.endsWith('\tmodule-info.java')) continue;
    const m = /^100(?:644|755) blob ([0-9a-f]+)\t((?:[\w$-]+\/)*[\w$-]+\.java)$/.exec(line);
    if (!m || paths.has(m[2].toLowerCase())) throw Error('不支持的源路径或文件名冲突');
    paths.add(m[2].toLowerCase());
    files.set(m[2], m[1]);
  }
  const batch = run('git', ['-C', repo, '--no-replace-objects', 'cat-file', '--batch'], {
    input: [...files.values()].join('\n') + '\n', encoding: null, maxBuffer: 64 * 1024 * 1024
  });
  let offset = 0;
  for (const [path, id] of files) {
    const end = batch.indexOf(10, offset);
    const header = /^([0-9a-f]+) blob (\d+)$/.exec(batch.toString('ascii', offset, end));
    if (!header || header[1] !== id) throw Error('源文件读取失败');
    offset = end + 1 + Number(header[2]);
    if (batch[offset++] !== 10) throw Error('源文件长度错误');
    const dest = join(folder, 'src', path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, batch.subarray(end + 1, offset - 1), { flag: 'wx' });
  }
  if (fingerprint(readFileSync(join(folder, 'src', profile.path.slice(profile.sourceRoot.length)), 'utf8')) !== version.hash)
    throw Error('绑定类摘要不一致');
  return files.size;
}

function execute(folder, cases, round) {
  const report = 'xml-' + round;
  let exit = 0;
  try {
    run(java, ['-Duser.language=en', '-jar', jar, 'execute', '--disable-ansi-colors', '--details=summary',
      '--fail-if-no-tests', '--reports-dir', report, '-cp', 'classes', '-c', suite, '-e', 'junit-jupiter'],
    { cwd: folder, env, stdio: 'pipe', timeout: 60000 });
  } catch (e) {
    if (e.status !== 1 || e.code || e.signal) throw e;
    exit = 1;
  }
  const xml = readFileSync(join(folder, report, 'TEST-junit-jupiter.xml'), 'utf8');
  const evidence = jupiterEvidence(xml, suite);
  const rows = parseReport(xml).sort((a, b) => a.test.localeCompare(b.test));
  const required = cases.map(c => suite + '#' + c.name + '()').sort();
  const failed = rows.filter(r => r.status !== 'PASS');
  if (!isDeepStrictEqual(rows.map(r => r.test).sort(), required) || evidence.started !== cases.length ||
      evidence.failed !== failed.length || exit !== Number(failed.length > 0)) throw Error('JUnit 执行与审核清单不符');
  return { xmlHash: fingerprint(xml), ...evidence, rows };
}

function measure(repo, version, snapshot) {
  const folder = mkdtempSync(join(tmpdir(), 'vr-junit-'));
  const start = Date.now();
  try {
    const files = materialize(repo, version, folder, snapshot.profile);
    writeFileSync(join(folder, suite + '.java'), snapshot.code);
    run(javac, ['-proc:none', '-encoding', 'UTF-8', '-sourcepath', 'src', '-classpath', jar,
      '-d', 'classes', suite + '.java'], { cwd: folder, env, stdio: 'pipe', timeout: 60000 });
    const compileMs = Date.now() - start;
    const rounds = [1, 2].map(i => execute(folder, snapshot.cases, i));
    return { sha: version.sha, files, compileMs, durationMs: Date.now() - start, rounds,
      stable: isDeepStrictEqual(rounds[0].rows, rounds[1].rows) && rounds[0].testSetHash === rounds[1].testSetHash };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export function runJUnit(repo, snapshot, { approve, trustCode }) {
  if (!trustCode || !approve || approve !== snapshot.planId) throw Error('必须审核计划并明确授权执行本地生产代码');
  if (createHash('sha256').update(readFileSync(jar)).digest('hex') !== jarHash) throw Error('JUnit Console 校验失败');
  const [base, target] = snapshot.profile.versions.map(v => measure(repo, v, snapshot));
  const outcomes = snapshot.cases.map(({ name, source }) => {
    const [before, after] = [base, target].map(s => s.rounds[0].rows.find(r => r.test === suite + '#' + name + '()').status);
    const status = !base.stable || !target.stable ? 'UNSTABLE' : [before, after].includes('ERROR') ? 'INCONCLUSIVE'
      : before === after ? (before === 'PASS' ? 'PASS' : 'BOTH_FAIL') : before === 'PASS' ? 'REGRESSION' : 'RECOVERED';
    return { name, source, before, after, status };
  });
  return { jarHash, codeHash: snapshot.codeHash, base, target, outcomes };
}
