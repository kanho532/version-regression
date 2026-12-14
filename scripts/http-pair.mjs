import { fork } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { git, root, run } from './runtime.mjs';
import { inspectContract } from './contract-profile.mjs';
import { fingerprint } from './plan-format.mjs';
import { reviewContract } from './contract-review.mjs';
import { executeStep } from './contract-runner.mjs';
import { checkTrace } from './plan-trace.mjs';

export function httpPair({ repo, base, target, file, entry, exact }) {
  if (file !== undefined && !file) throw Error('请指定契约文件');
  if (!repo || !base || !target || !/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.mjs$/.test(entry ?? ''))
    throw Error('需要仓库、两个提交和仓库内单文件 .mjs 入口');
  const profiles = [base, target].map(ref => inspectContract(repo, ref, file ?? 'openapi.json', { exact }));
  const [left, right] = profiles;
  if (left.sha === right.sha) throw Error('请选择两个不同的提交');
  if (left.contractHash !== right.contractHash || !isDeepStrictEqual(left.operations, right.operations))
    throw Error('两端契约不一致，需要先复核判定依据');
  if (!right.operations.length) throw Error('没有可执行的 GET 接口');
  const files = [];
  const versions = profiles.map(({ sha, file, contractHash }) => {
    const cmd = (...args) => git(repo, '--no-replace-objects', ...args);
    if (!/^100(?:644|755) blob /.test(cmd('ls-tree', sha, '--', entry))) throw Error('入口必须是提交中的普通文件');
    const bytes = run('git', ['-C', repo, '--no-replace-objects', 'cat-file', 'blob', sha + ':' + entry],
      { encoding: 'buffer', maxBuffer: 1024 * 1024 });
    if (!bytes.length) throw Error('入口为空');
    files.push(bytes);
    return { sha, file, contractHash, entry, entryHash: fingerprint(bytes) };
  });
  return { profile: { ...right, source: 'HTTP_PAIR', versions }, files };
}

export function pairChange({ base, baseRepeat, target, repeat }, previous) {
  const attempts = [base, baseRepeat, target, repeat];
  if (attempts.some(a => !['PASS', 'FAIL'].includes(a.status) || a.cleanup !== 'STOPPED' || !a.verified))
    return 'INCONCLUSIVE';
  const stable = (a, b) => a.status === b.status && isDeepStrictEqual(a.checks, b.checks);
  if (!stable(base, baseRepeat) || !stable(target, repeat)) return 'UNSTABLE';
  if (previous && !stable(previous, base)) return 'BASE_DRIFT';
  return base.status === 'PASS' ? target.status === 'PASS' ? 'STILL_PASSING' : 'NEW_FAILURE'
    : target.status === 'PASS' ? 'FIXED' : 'STILL_FAILING';
}

async function observe(cwd, version, item) {
  const start = Date.now();
  const id = randomUUID();
  const host = join(root, 'scripts', 'http-handler-host.mjs');
  const child = fork(host, [version.entryHash], {
    cwd, env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {},
    windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    execArgv: ['--permission', '--allow-fs-read=' + host, '--allow-fs-read=' + join(cwd, 'handler.mjs'),
      '--max-old-space-size=96']
  });
  let timer, ended = false;
  const stopped = new Promise(resolve => child.once('close', () => { ended = true; resolve(); }));
  let verified = false;
  let result;
  try {
    const { port, hash } = await new Promise((resolve, reject) => {
      timer = setTimeout(reject, 5000);
      child.once('message', resolve);
      child.once('error', reject);
      child.once('exit', reject);
    });
    if (hash !== version.entryHash || !Number.isInteger(port) || port < 1 || port > 65535) throw Error();
    verified = true;
    result = await executeStep(port, item);
    if (ended || child.exitCode !== null) throw Error();
  } catch {
    result = { id: item.id, status: 'ERROR', checks: [], reason: '独立服务启动失败、身份不符或提前退出' };
  } finally {
    clearTimeout(timer);
    if (!ended) child.kill('SIGKILL');
    await stopped;
  }
  return { ...result, attemptId: id, verified, sha: version.sha, entryHash: version.entryHash,
    durationMs: Date.now() - start, cleanup: 'STOPPED' };
}

export async function runPair(snapshot, pair, { approve, trustCode } = {}) {
  if (!trustCode || !approve || snapshot.planId !== approve) throw Error('需要信任源码并确认计划摘要');
  if (!process.allowedNodeEnvironmentFlags.has('--permission')) throw Error('请使用支持 --permission 的 Node.js 22.13 以上版本');
  const { profile, files } = pair;
  if (profile.source !== 'HTTP_PAIR' || !snapshot.manifest) throw Error('仅执行已冻结的接口双版本计划');
  checkTrace(snapshot);
  const { cases } = reviewContract(snapshot, profile);
  const rows = [];
  const folder = join(root, '.local');
  mkdirSync(folder, { recursive: true });
  const tmp = mkdtempSync(join(folder, 'http-pair-'));
  try {
    const dirs = profile.versions.map(({ entryHash }, i) => {
      if (entryHash !== fingerprint(files[i])) throw Error('待执行文件与计划摘要不符');
      const dir = join(tmp, String(i));
      mkdirSync(dir);
      writeFileSync(join(dir, 'handler.mjs'), files[i], { flag: 'wx' });
      return dir;
    });
    for (const item of cases) {
      const attempt = index => observe(dirs[index], profile.versions[index], item);
      const row = { id: item.id, base: await attempt(0), baseRepeat: await attempt(0),
        target: await attempt(1), repeat: await attempt(1) };
      rows.push({ ...row, change: pairChange(row, snapshot.reuse?.previous[rows.length]) });
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
  return { versions: profile.versions, runtime: process.version, cleanup: 'REMOVED', rows };
}
