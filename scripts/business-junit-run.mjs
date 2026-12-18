import { delimiter, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { changeCoverage, changeVerdict } from './change-coverage.mjs';
import { isDeepStrictEqual } from 'node:util';
import { SaxesParser } from 'saxes';
import { java, javac, run } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';
import { libraries, libraryHash } from './junit-libraries.mjs';
import { jupiterEvidence } from './jupiter-evidence.mjs';
import { parseReport } from './surefire.mjs';
import { classpath } from './junit-build.mjs';

const suite = 'GeneratedRegressionTest';
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  /^(Path|SystemRoot|JAVA_HOME|TEMP|TMP|LANG)$/i.test(k)));

// Read blobs from the signed-off subtree, never worktree files or filters.
function sources(repo, version, folder, profile) {
  const git = (args, options) => run('git', ['-C', repo, '--no-replace-objects', ...args],
    { maxBuffer: 80 * 1024 * 1024, ...options });
  const files = [], seen = new Set();
  for (const line of git(['ls-tree', '-r', '-z', version.tree]).split('\0')) {
    if (!line.endsWith('.java') || /[\/\t]module-info\.java$/.test(line)) continue;
    const m = /^100(?:644|755) blob ([a-f0-9]+)\t((?:[\w$-]+\/)*[\w$-]+\.java)$/.exec(line);
    if (!m || seen.has(m[2].toLowerCase())) throw Error('源路径异常或大小写冲突');
    files.push({ id: m[1], path: m[2] });
    seen.add(m[2].toLowerCase());
  }
  const buffer = git(['cat-file', '--batch'], { input: files.map(f => f.id + '\n').join(''), encoding: null });
  let start = 0;
  for (const { id, path } of files) {
    const pos = buffer.indexOf(10, start);
    const header = /^([a-f0-9]+) blob (\d+)$/.exec(buffer.toString('ascii', start, pos));
    if (!header || header[1] !== id) throw Error('Git 对象不符');
    start = pos + 1 + Number(header[2]);
    if (buffer[start] !== 10) throw Error('Git 数据截断');
    const file = join(folder, 'src', path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, buffer.subarray(pos + 1, start++), { flag: 'wx' });
  }
  if (profile) {
    const subject = join(folder, 'src', profile.path.slice(profile.sourceRoot.length));
    if (fingerprint(readFileSync(subject, 'utf8')) !== version.hash) throw Error('目标生产类与审核版本不同');
  }
  return files.length;
}

function coverage(xml, type, method) {
  const parser = new SaxesParser();
  const methods = [];
  let current,owner;
  parser.on('opentag', ({ name, attributes: a }) => {
    if(name==='class')owner=a.name;
    if (name === 'method' && owner===type.replaceAll('.','/') && a.name === method) {
      current = { descriptor: a.desc, covered: 0, missed: 0, instructions: 0 };
      methods.push(current);
    }
    if (current && name === 'counter') {
      if (a.type === 'BRANCH') Object.assign(current, { covered: Number(a.covered), missed: Number(a.missed) });
      if (a.type === 'INSTRUCTION') current.instructions = Number(a.covered);
    }
  });
  parser.on('closetag', tag => { if (tag.name === 'method') current = undefined; });
  parser.write(xml).close();
  if (!methods.length) throw Error('未找到目标方法的覆盖记录');
  return methods;
}

function measure(repo, snapshot, version, lib, compileOnly = false) {
  const folder = mkdtempSync(join(tmpdir(), 'junit-service-'));
  const options = { cwd: folder, env, timeout: 90000, stdio: 'pipe', maxBuffer: 4194304 };
  const start = Date.now();
  try {
    const { profile, cases, code } = snapshot;
    const { type, method } = profile.spec;
    let sourceCount = sources(repo, version, folder, profile);
    writeFileSync(join(folder, suite + '.java'), code);
    const original = version.build ?? { jars: [], modules: [] };
    const build = snapshot.recoveredJars ? { ...original, jars: [...original.jars,...snapshot.recoveredJars] } : original;
    const locked = [lib.junit, ...lib.dependency], extra = classpath(build);
    const cp = [...locked, ...extra].join(delimiter);
    const attempts = [];
    const compile = (phase, path) => {
      try {
        run(javac, ['-J-Duser.language=en', '-J-Dfile.encoding=UTF-8', '-XDrawDiagnostics', '-encoding', 'UTF-8', '-proc:none', '-parameters', '-g', '-d', 'classes',
          '-classpath', path, '-sourcepath', 'src', suite + '.java'], options);
        attempts.push({ phase, ok: true });
        return true;
      } catch (e) {
        if (e.signal || e.code || !e.stderr) throw e;
        attempts.push({ phase, ok: false, diagnostics: String(e.stderr).slice(0,6000) });
        return false;
      }
    };
    let compiled = compile('LOCKED', locked.join(delimiter));
    if (!compiled && (extra.length || build.modules.length)) {
      for (const sibling of build.modules) sourceCount += sources(repo, sibling, folder);
      compiled = compile('MAVEN', cp);
    }
    if (compileOnly) return { sha: version.sha, compiled, attempts, build };
    if (!compiled) throw Error('编译失败，请运行编译诊断与修复。' + attempts.at(-1).diagnostics.slice(0,1600));
    const compileMs = Date.now() - start;
    const classFile = 'classes/' + type.replaceAll('.', '/') + '.class';
    const classHash = fingerprint(readFileSync(join(folder, classFile)));
    const focus=snapshot.focus?.versions[profile.versions.indexOf(version)];
    const measuredClasses=new Map([[type,classFile]]);
    for(const g of focus?.goals??[]) {
      if(!/^[\w$]+(?:\.[\w$]+)*$/.test(g.type))continue;
      const path='classes/'+g.type.replaceAll('.','/')+'.class';
      if(existsSync(join(folder,path)))measuredClasses.set(g.type,path);
    }
    const rounds = [1, 2].map(i => {
      const reports = 'report' + i;
      let exit = 0;
      try {
        run(java, ['-Duser.language=en', '-Dfile.encoding=UTF-8',
          ...(profile.spec.mocks?.length ? ['-javaagent:' + lib.dependency.find(p => p.includes('mockito-core-'))] : []),
          ...(i === 1 ?
          ['-javaagent:' + lib.agent + '=destfile=hits.exec,includes=' + [...measuredClasses.keys()].join(':')] : []),
        '-cp', ['classes', cp].join(delimiter), 'org.junit.platform.console.ConsoleLauncher', 'execute',
        '--disable-ansi-colors', '--details=summary', '--fail-if-no-tests', '--reports-dir', reports,
        '-c', suite, '-e', 'junit-jupiter'], options);
      } catch (e) {
        if (e.status !== 1 || e.signal || e.code) throw e;
        exit = 1;
      }
      const xml = readFileSync(join(folder, reports, 'TEST-junit-jupiter.xml'), 'utf8');
      const proof = jupiterEvidence(xml, suite);
      const rows = parseReport(xml).sort((a,b) => a.test.localeCompare(b.test));
      const required = cases.map(c => suite + '#' + c.name + '()').sort();
      if (!isDeepStrictEqual(rows.map(r => r.test).sort(), required) || proof.started !== cases.length ||
          proof.failed !== rows.filter(r => r.status !== 'PASS').length || exit !== Number(proof.failed > 0))
        throw Error('执行身份、退出码或用例数与计划不一致');
      return { ...proof, xmlHash: fingerprint(xml), rows };
    });
    run(java, ['-jar', lib.cli, 'report', 'hits.exec', ...[...measuredClasses.values()].flatMap(path=>['--classfiles',path]), '--xml', 'hits.xml'], options);
    const xml = readFileSync(join(folder, 'hits.xml'), 'utf8');
    return { sha: version.sha, sourceCount, attempts, classHash, compileMs, durationMs: Date.now() - start,
      coverage: coverage(xml, type, method), coverageHash: fingerprint(xml), rounds,
      ...(focus&&{changes:changeCoverage(xml,focus,measuredClasses)}),
      stable: isDeepStrictEqual(rounds[0].rows, rounds[1].rows) && rounds[0].testSetHash === rounds[1].testSetHash };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export function compileBusiness(repo, snapshot) {
  const lib = libraries();
  return snapshot.profile.versions.map(v => measure(repo, snapshot, v, lib, true));
}

export function executeBusiness(repo, snapshot, approval) {
  if (!approval.trustCode || !approval.approvedPlan || snapshot.planId !== approval.approvedPlan ||
      snapshot.libraryHash !== libraryHash || snapshot.codeHash !== fingerprint(snapshot.code)) throw Error('未授权执行或依赖已变化');
  const lib = libraries();
  const [base, target] = snapshot.profile.versions.map(v => measure(repo, snapshot, v, lib));
  const outcomes = snapshot.cases.map(({ name, source }) => {
    const [before, after] = [base, target].map(s => s.rounds[0].rows.find(r => r.test === suite + '#' + name + '()'));
    const status = !base.stable || !target.stable ? 'UNSTABLE'
      : [base, target].some(s => !s.coverage.some(c => c.instructions > 0)) ||
        [before, after].some(r => r.status === 'ERROR') ? 'INCONCLUSIVE'
      : before.status === after.status ? (before.status === 'PASS' ? 'PASS' : 'BOTH_FAIL')
      : before.status === 'PASS' ? 'REGRESSION' : 'RECOVERED';
    return { name, source, before: before.status, after: after.status, status, detail: after.error ?? before.error };
  });
  const result={ codeHash: snapshot.codeHash, libraryHash, base, target, outcomes };
  if(snapshot.focus)result.changeVerdict=changeVerdict(snapshot,result);
  return result;
}
