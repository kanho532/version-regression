import { validModule, moduleInventory } from './module-inventory.mjs';
import { recommendations } from './junit-lifecycle.mjs';
import { createHash } from 'node:crypto';
import { integrationOrder } from './integration-order.mjs';
import { dependencyEvidence, sourceCheck, testIndex } from './test-source.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { java, root } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { readCatalog, saveCase, proposal, appendCases, junitMethod } from './catalog.mjs';

const execute = promisify(execFile);
const analyses = new PlanStore(join(root, '.local', 'analyses'));
const plans = new PlanStore();

export function registryPath() {
  return resolve(process.env.REGRESSION_PROJECTS || join(root, '.local', 'projects.json'));
}

export async function projects() {
  const file = registryPath();
  try {
    const entries = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
    if (!Array.isArray(entries) || entries.some(entry => !entry || typeof entry.id !== 'string'
        || !/^[A-Za-z0-9_-]+$/.test(entry.id) || typeof entry.repo !== 'string'
        || !entry.repo || typeof entry.catalog !== 'string' || !entry.catalog)
        || new Set(entries.map(entry => entry.id)).size !== entries.length) {
      throw new Error('Expected unique project IDs with repo and catalog paths');
    }
    return entries;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function registered(projectId) {
  const project = (await projects()).find(entry => entry.id === projectId);
  if (!project) throw new Error('Unknown project ID');
  return project;
}

export async function projectCatalog(projectId) {
  return readCatalog(await registered(projectId));
}

export async function reviseCase({ projectId, ...edit }) {
  return saveCase(await registered(projectId), edit);
}

export async function analyzeVersions({ projectId, base, target, module = '', depth = 3 }) {
  const project = await registered(projectId);
  const repo = await realpath(resolve(root, project.repo));
  await realpath(join(repo, '.git'));
  const { catalog, version: catalogVersion } = await readCatalog(project);
  const workspace = join(root, '.local', 'tasks');
  await mkdir(workspace, { recursive: true });
  const task = await mkdtemp(join(workspace, 'analysis-'));
  try {
    const snapshot = join(task, 'catalog.json');
    await writeFile(snapshot, JSON.stringify(catalog));
    const { stdout } = await execute(java, ['-jar', join(root, 'target', 'version-regression.jar'),
      repo, base, target, snapshot, String(depth), ...(module ? [module] : [])], {
      cwd: root, timeout: 90_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true,
    });
    const analysis = { ...JSON.parse(stdout), projectId, catalogVersion };
    const { planId: analysisId } = analyses.save({ analysis, catalog });
    const { baseSha, targetSha, changes, serviceChanges, resourceChanges, unboundTypes, diagnostics } = analysis;
    const files = analysis.files.map(({ kind, oldPath, newPath }) => ({ kind, oldPath, newPath }));
    return { analysisId, projectId, ...(module ? { module } : {}), baseSha, targetSha, changes, serviceChanges, resourceChanges, files, unboundTypes, diagnostics,
      junitRecommendations: recommendations(project, analysis, catalog) };
  } finally {
    await rm(task, { recursive: true, force: true });
  }
}

export function draftPlan({ analysisId }) {
  const { analysis, catalog } = analyses.read(analysisId);
  const { planId, items, status } = plans.draft({ ...analysis, analysisId }, catalog);
  return { planId, status, analysisId, items };
}

export async function repositoryCommand(projectId, args, maxBuffer = 4 * 1024 * 1024) {
  const project = (await projects()).find(entry => entry.id === projectId);
  if (!project) throw new Error('未登记该项目');
  const repo = await realpath(resolve(root, project.repo));
  await realpath(join(repo, '.git'));
  const { stdout } = await execute('git', ['--no-replace-objects', '-C', repo, ...args], {
    windowsHide: true, timeout: 15000, maxBuffer,
  });
  return stdout;
}

export async function resolveModuleCommit(projectId, revision) {
  const sha = (await repositoryCommand(projectId, [
    'rev-parse', '--verify', '--end-of-options', revision + '^{commit}'
  ])).trim();
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('无法确定提交版本');
  return sha;
}

export async function listModules({ projectId, revision, base }) {
  const sha = await resolveModuleCommit(projectId, revision);
  const baseSha = !base ? undefined : base === revision ? sha : await resolveModuleCommit(projectId, base);
  const readTree = commit => repositoryCommand(projectId, ['ls-tree', '-rz', commit], 64 * 1024 * 1024);
  const tree = await readTree(sha);
  const baseline = !baseSha ? undefined : baseSha === sha ? tree : await readTree(baseSha);
  return { projectId, sha, ...(baseSha ? { baseSha } : {}), ...moduleInventory(tree, baseline) };
}

export async function revisions(projectId) {
  const output = await repositoryCommand(projectId, [
    'log', '--all', '--max-count=100', '--format=%H%x00%cs%x00%D%x00%s',
  ]);
  return output.split(/\r?\n/).filter(Boolean).map(line => {
    const [sha, date, refs, subject] = line.split('\0');
    return { sha, date, refs, subject };
  });
}

export async function sourceDiff(analysisId, index) {
  const { analysis } = analyses.read(analysisId);
  const file = analysis.files[index];
  if (!file) throw new Error('找不到该文件变更');
  const paths = [...new Set([file.oldPath, file.newPath].filter(Boolean))];
  if (!paths.every(path => path.startsWith((analysis.module ? analysis.module + '/' : '') + 'src/main/java/') && path.endsWith('.java'))) {
    throw new Error('只支持生产 Java 源码预览');
  }
  const patch = await repositoryCommand(analysis.projectId, [
    '--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--no-color', '--find-renames',
    '--unified=3', analysis.baseSha, analysis.targetSha, '--', ...paths,
  ]);
  return { patch };
}

async function scanTests(repo, sha, module = '') {
  validateModule(module);
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('需要完整的提交 SHA');
  const { stdout } = await execute(java, ['-jar', join(root, 'target/version-regression.jar'), '--junit', repo, sha, ...(module ? [module] : [])],
    { cwd: root, windowsHide: true, timeout: 60000, maxBuffer: 8388608 });
  const result = JSON.parse(stdout);
  if (result.sha !== sha) throw Error('测试源码版本不符');
  return result;
}

function validateModule(module) {
  if (!validModule(module)) {
    throw Error('模块目录应为仓库内的相对路径，例如 libs/core');
  }
}

export async function classOrder({ projectId, sha, module = '' }) {
  validateModule(module);
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('需要完整的提交 SHA');
  const project = await registered(projectId);
  const repo = await realpath(resolve(root, project.repo));
  await realpath(join(repo, '.git'));
  const { stdout } = await execute(java, ['-jar', join(root, 'target/version-regression.jar'), '--graph', repo, sha, ...(module ? [module] : [])],
    { cwd: root, windowsHide: true, timeout: 300000, maxBuffer: 128 * 1024 * 1024 });
  const graph = JSON.parse(stdout);
  if (graph.sha !== sha) throw Error('类依赖图版本不符');
  if (!graph.types.length) throw Error('未找到可分析的 Java 类型，请核对提交和模块目录');
  return { projectId, ...(module ? { module } : {}), ...integrationOrder(graph) };
}

export async function catalogTests({ projectId, sha, module = '' }) {
  const project = await registered(projectId);
  const repo = await realpath(resolve(root, project.repo));
  await realpath(join(repo, '.git'));
  const { catalog, token, version } = await readCatalog(project);
  const snapshot = await scanTests(repo, sha, module);
  const bindings = new Map(catalog.cases.filter(c => c.junit).map(c => [c.junit, c.id]));
  const index = new Map();
  for (const item of snapshot.methods) index.set(item.test, index.has(item.test) ? null : item);
  const methods = [];
  const ambiguous = [];
  for (const [test, item] of index) {
    if (!item) ambiguous.push(test);
    else methods.push({ test, path: item.path, line: item.line, framework: item.framework, targets: item.targets ?? [], caseId: bindings.get(test) });
  }
  for (const method of methods) method.proposal = proposal(method);
  const unresolved = [...bindings].filter(([test]) => !index.get(test)).map(([test, caseId]) =>
    ({ caseId, test, reason: index.has(test) ? 'AMBIGUOUS' : 'NOT_FOUND' }));
  const scanId = createHash('sha256').update(JSON.stringify([projectId, sha, module, token, methods])).digest('hex');
  return { projectId, sha, ...(module ? { module } : {}), scanId, token, version, methods, ambiguous, unresolved, warnings: snapshot.warnings };
}

export async function importTests({ projectId, sha, module = '', scanId, token, tests }) {
  const project = await registered(projectId);
  const scan = await catalogTests({ projectId, sha, module });
  if (scan.token !== token) throw Error('目录已变化，请重新扫描');
  if ((module || scanId !== undefined) && scanId !== scan.scanId) throw Error('扫描范围或候选方法已变化，请重新扫描');
  const index = new Map(scan.methods.map(m => [m.test, m.proposal]));
  const rows = tests.map(test => index.get(test));
  if (rows.some(row => !row) || new Set(tests).size !== tests.length) throw Error('请选择未绑定且有关联类的唯一方法');
  return appendCases(project, token, rows);
}

export async function discoverTests({ planId }) {
  const { analysis, schedule } = plans.read(planId);
  const selected = plans.execution(planId, analysis.targetSha);
  const project = await registered(analysis.projectId);
  const repo = await realpath(resolve(root, project.repo));
  await realpath(join(repo, '.git'));
  const [base, target] = analysis.baseTests && analysis.targetTests
    ? [analysis.baseTests, analysis.targetTests]
    : await Promise.all([scanTests(repo, analysis.baseSha, analysis.module), scanTests(repo, analysis.targetSha, analysis.module)]);
  const previous = testIndex(base);
  const current = testIndex(target);
  const excluded = [...current].filter(([test, entry]) => !entry || !junitMethod.safeParse(test).success);
  const excludedNames = new Set(excluded.map(([test]) => test));
  return { planId, baseSha: base.sha, targetSha: target.sha,
    cases: selected.map(({ caseId, title, revision, junit }) => ({ caseId, title, revision,
      requiredTest: junit ?? schedule?.evidence.find(e => e.caseId === caseId)?.test })),
    methods: target.methods.filter(item => !excludedNames.has(item.test)).map(item => ({ ...item, inBaseline: Boolean(previous.get(item.test)),
      ...dependencyEvidence(previous.get(item.test), current.get(item.test)),
      sourceCheck: sourceCheck(previous.get(item.test), current.get(item.test)) })),
    warnings: [...base.warnings.map(w => 'BASE ' + w), ...target.warnings.map(w => 'TARGET ' + w),
      ...excluded.map(([test, entry]) => (entry ? 'Maven 选择器不支持 ' : '目标方法重名 ') + test)] };
}

export async function junitDiff({ planId, test, dependency }) {
  const { analysis } = plans.read(planId);
  const { baseSha, targetSha, baseTests, targetTests } = analysis;
  plans.execution(planId, targetSha);
  if (!baseTests?.sources || !targetTests?.sources) throw Error('此计划缺少测试依赖快照，请重新分析');
  const before = testIndex(baseTests).get(test);
  const after = testIndex(targetTests).get(test);
  if (!after) throw Error('目标版本没有唯一的测试方法');
  const files = dependency === undefined ? [before?.path, after.path].filter(Boolean)
    : [dependencyEvidence(before, after).changedDependencies[dependency]];
  if (!files.every(path => path?.startsWith((analysis.module ? analysis.module + '/' : '') + 'src/test/java/') && path.endsWith('.java')
      && !path.split('/').some(part => !part || part === '..' || part === '.'))) {
    throw Error('无效的测试依赖序号或路径');
  }
  const paths = [...new Set(files)];
  const result = { planId, test, baseSha, targetSha, paths };
  if (!analysis.files.some(file => paths.includes(file.oldPath) || paths.includes(file.newPath))) {
    return { ...result, patch: '', message: '文件内容没有直接变更，请检查引用关系是否变化。' };
  }
  const patch = await repositoryCommand(analysis.projectId, [
    '--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames',
    '--unified=3', baseSha, targetSha, '--', ...paths
  ]);
  if (patch.length > 128000) throw Error('测试差异过大，请在本机 Git 中查看');
  return { ...result, patch };
}
