import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, realpathSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const windows = process.platform === 'win32';

export async function configure(env = process.env) {
  const paths = (env.PATH || '').split(delimiter).filter(Boolean);
  const executable = name => windows ? name + '.exe' : name;
  const jdk = bin => ['java', 'javac'].every(name => existsSync(join(bin, executable(name))));
  const compilerDir = paths.find(path => existsSync(join(path, executable('javac'))));
  const bin = env.JAVA_HOME ? join(env.JAVA_HOME, 'bin') :
    compilerDir && dirname(realpathSync(join(compilerDir, executable('javac'))));
  if (bin && jdk(bin)) {
    if (!env.JAVA_HOME) env.JAVA_HOME = dirname(bin);
    paths.unshift(bin);
  }
  const mvn = windows ? 'mvn.cmd' : 'mvn';
  const local = join(root, '.local', 'tools', 'apache-maven-3.9.11', 'bin');
  if (!paths.some(path => existsSync(join(path, mvn))) && existsSync(join(local, mvn))) paths.push(local);
  env.PATH = [...new Set(paths)].join(delimiter);
  if (windows && !env.PLAYWRIGHT_CHANNEL) {
    const { chromium } = await import('playwright');
    const edge = [env['ProgramFiles(x86)'], env.ProgramFiles].some(path =>
      path && existsSync(join(path, 'Microsoft', 'Edge', 'Application', 'msedge.exe')));
    if (!existsSync(chromium.executablePath()) && edge) env.PLAYWRIGHT_CHANNEL = 'msedge';
  }
}

export async function listenWorkbench(port, reportsOnly = false) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('端口应为 0 到 65535 的整数');
  const { workbench } = await import('./workbench.mjs');
  const server = workbench({ reportsOnly });
  async function bind(number) {
    server.listen(number, '127.0.0.1');
    await once(server, 'listening');
  }
  try {
    await bind(port);
  } catch (error) {
    if (!port || error.code !== 'EADDRINUSE') throw error;
    console.warn('端口 ' + port + ' 已占用，改用系统分配的空闲端口。');
    await bind(0);
  }
  return server;
}

async function main() {
  const { values } = parseArgs({ options: { check: { type: 'boolean' }, reports: { type: 'boolean' } } });
  if (!values.reports) await configure();
  const result = spawnSync(process.execPath, ['scripts/doctor.mjs', ...(values.reports ? ['--offline'] : [])],
    { cwd: root, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (!values.reports) console.error('只需展示内置实验时可运行 npm run present -- --reports');
    process.exitCode = 1;
    return;
  }
  if (values.check) return;
  const server = await listenWorkbench(Number(process.env.PORT || 4173), Boolean(values.reports));
  console.log('打开 http://127.0.0.1:' + server.address().port + (values.reports ? ' · 只读实验演示' : ' · 完整工作台') + '。按 Ctrl+C 退出。');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
