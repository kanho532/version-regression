import { moduleInventory } from './module-inventory.mjs';
import { randomUUID } from 'node:crypto';
import { mkdir, open, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { projects, registryPath } from './analysis-service.mjs';
import { readCatalog } from './catalog.mjs';
import { git, root, run } from './runtime.mjs';

async function register() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    preview: { type: 'boolean' }, catalog: { type: 'string' }
  } });
  const [id, path] = positionals;
  if (positionals.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(id) || !path) {
    throw Error('用法 npm run project:add -- <项目编号> <本地仓库路径> [--catalog 用例文件] [--preview]');
  }
  const repo = await realpath(resolve(root, path));
  await realpath(join(repo, '.git'));
  const head = git(repo, 'rev-parse', '--verify', 'HEAD^{commit}').trim();
  const commits = git(repo, 'rev-list', '--first-parent', '--max-count=2', head).trim().split(/\r?\n/);
  const inventory = moduleInventory(run('git', ['--no-replace-objects', '-C', repo, 'ls-tree', '-rz', head],
    { maxBuffer: 64 * 1024 * 1024 }));
  const javaFiles = inventory.modules.find(row => !row.module)?.javaFiles ?? 0;
  const catalog = values.catalog === undefined ? 'fixtures/empty-catalog.json' :
    await realpath(resolve(root, values.catalog));
  const entry = { id, repo, catalog };
  const { catalog: data, version } = await readCatalog(entry);
  const file = registryPath();
  const check = async () => {
    const entries = await projects();
    if (entries.some(existing => existing.id === id)) throw Error('项目编号已登记，未覆盖原配置');
    return entries;
  };
  if (values.preview) {
    await check();
  } else {
    await mkdir(dirname(file), { recursive: true });
    const lock = file + '.lock';
    const handle = await open(lock, 'wx').catch(error => {
      if (error.code === 'EEXIST') throw Error('登记文件已锁定，请稍后重试');
      throw error;
    });
    const staging = file + '.' + randomUUID() + '.tmp';
    try {
      const entries = await check();
      await writeFile(staging, JSON.stringify([...entries, entry], null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      await rename(staging, file);
    } finally {
      await handle.close();
      await rm(lock, { force: true });
      await rm(staging, { force: true });
    }
  }
  const warnings = [];
  if (!javaFiles) warnings.push(inventory.modules.some(row => row.javaFiles)
    ? '根目录没有生产源码，分析时请选择子模块。' : 'HEAD 未发现标准目录下的 Java 生产源码。');
  if (!commits[1]) warnings.push('HEAD 缺少可用的上一版提交。');
  if (!data.cases.length) warnings.push('目录为空。可从“AI 测试档案”检查项目入口，或在用例管理中绑定已有测试。');
  return { projectId: id, registered: !values.preview, target: head, base: commits[1] ?? null,
    javaFiles, ...inventory, catalogVersion: version, cases: data.cases.length, warnings };
}

try {
  console.log(JSON.stringify(await register(), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
