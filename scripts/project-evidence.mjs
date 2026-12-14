import { isDeepStrictEqual } from 'node:util';
import { resolve } from 'node:path';
import { z } from 'zod';
import { root } from './runtime.mjs';
import { projects, projectCatalog, resolveModuleCommit, repositoryCommand, catalogTests } from './analysis-service.mjs';
import { moduleInventory, validModule } from './module-inventory.mjs';
import { inspectOpenApi, inspectSpring } from './contract-profile.mjs';

const ref = z.string().trim().min(1).max(256);
export const evidenceScope = z.object({
  projectId: z.string().regex(/^[A-Za-z0-9_-]+$/), base: ref, target: ref,
  module: z.string().refine(validModule).optional()
}).strict();

function status(left, right) {
  return !left ? 'ADDED' : !right ? 'DELETED' : isDeepStrictEqual(left, right) ? 'UNCHANGED' : 'MODIFIED';
}

function fileIndex(tree) {
  const files = new Map();
  for (const row of tree.split('\0')) {
    if (!row) continue;
    const tab = row.indexOf('\t');
    const [mode, , hash] = row.slice(0, tab).split(' ');
    const path = row.slice(tab + 1);
    const kind = /(?:^|\/)(?:openapi|swagger)\.(?:json|ya?ml)$/i.test(path) ? 'contract'
      : /\.html?$/i.test(path) ? 'page' : /\.mjs$/i.test(path) ? 'module' : null;
    if (kind) files.set(path, { kind, hash, regular: /^100(644|755)$/.test(mode) });
  }
  return files;
}

async function openApi(projectId, sha, path, blob) {
  if (!blob) return null;
  const raw = await repositoryCommand(projectId, ['cat-file', 'blob', blob.hash], 1024 * 1024);
  const profile = inspectOpenApi(raw, sha, path);
  return { sha, hash: profile.contractHash, operations: profile.operations, skipped: profile.skipped };
}

async function describeFiles(projectId, base, target, before, after) {
  const left = fileIndex(before), right = fileIndex(after);
  const entries = [];
  let parsed = 0;
  for (const file of [...new Set([...left.keys(), ...right.keys()])].sort()) {
    const old = left.get(file), current = right.get(file);
    const { kind } = old ?? current;
    const row = { file, kind, status: status(old, current), baseBlob: old?.hash, targetBlob: current?.hash };
    entries.push(row);
    if ([old, current].some(f => f && !f.regular)) {
      row.reason = '链接或子模块不作为源码入口';
      continue;
    }
    if (!old || !current) row.reason = '该路径只在一侧存在';
    if (kind !== 'contract') {
      if (row.reason) continue;
      const usable = /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(html|mjs)$/i.test(file);
      if (!usable || (kind === 'module' && !file.endsWith('.mjs'))) row.reason = '当前执行器不支持此扩展名或路径';
      else if (kind === 'page') row.action = 'PREVIEW_FORMS';
      else {
        row.candidate = true;
        row.reason = '仅识别到模块文件，需确认是否为独立、可信的 HTTP 入口';
      }
      continue;
    }
    if (!file.endsWith('.json')) {
      row.reason = '只解析 JSON 契约，其他格式需要转换';
      continue;
    }
    if (++parsed > 12) {
      row.reason = '超过本次自动解析上限，请用 contract inspect --file 单独核对';
      continue;
    }
    for (const [side, sha, blob] of [['base', base, old], ['target', target, current]]) {
      try {
        row[side] = await openApi(projectId, sha, file, blob);
      } catch {
        row[side] = { sha, error: '契约无法读取、格式不支持或超过 1 MiB' };
        row.reason = '契约解析失败';
      }
    }
    const a = row.base?.operations ?? [], b = row.target?.operations ?? [];
    row.routes = [...new Set([...a, ...b].map(o => o.path))].map(path => ({
      path, status: status(a.find(o => o.path === path), b.find(o => o.path === path))
    }));
    if (row.reason) continue;
    if (row.base.hash !== row.target.hash) row.reason = '契约已变化，需要复核共同预期';
    else if (!a.length) row.reason = '没有支持的公开只读 GET';
    else if (a.length > 24) row.reason = '超过单批 24 个操作的上限';
    else row.action = 'REVIEW_CONTRACT';
  }
  return entries;
}

async function javaEvidence(projectId, repo, sha, module, files) {
  const evidence = { sha, issues: [] };
  if (files.javaFiles) {
    try {
      const { candidates, skipped } = inspectSpring(repo, sha, undefined, module);
      evidence.spring = { candidates, skipped };
    } catch {
      evidence.issues.push('Spring 扫描未完成，请检查 JDK、分析器构建和源码诊断');
    }
  }
  if (files.testFiles) {
    try {
      const { methods, warnings, unresolved, ambiguous } = await catalogTests({ projectId, sha, module });
      evidence.junit = { methods: methods.map(({ test, path, line, framework, caseId }) =>
        ({ test, path, line, framework, caseId })), warnings, unresolved, ambiguous };
    } catch {
      evidence.issues.push('测试源码识别未完成，不能认定无 JUnit 用例');
    }
  }
  return evidence;
}

export async function projectEvidence(input) {
  const { projectId, base: from, target: to, module } = evidenceScope.parse(input);
  const project = (await projects()).find(p => p.id === projectId);
  if (!project) throw Error('项目未登记');
  const repo = resolve(root, project.repo);
  const base = await resolveModuleCommit(projectId, from);
  const target = await resolveModuleCommit(projectId, to);
  if (base === target) throw Error('需要两个不同的提交');
  const tree = sha => repositoryCommand(projectId, ['ls-tree', '-rz', sha], 64 * 1024 * 1024);
  const before = await tree(base), after = await tree(target);
  const inventory = moduleInventory(after, before);
  const { catalog, version } = await projectCatalog(projectId);
  const entries = await describeFiles(projectId, base, target, before, after);
  const warnings = inventory.unsupported.map(path => '未支持的模块路径 ' + path);
  const modules = inventory.modules;
  if (module !== undefined && !modules.some(m => m.module === module)) throw Error('未识别指定的 Java 模块');
  const selected = module === undefined ? modules.slice(0, 1) : modules.filter(m => m.module === module);
  const java = [];
  for (const item of selected) {
    const a = await javaEvidence(projectId, repo, base, item.module, item.base);
    const b = await javaEvidence(projectId, repo, target, item.module, item);
    java.push({ module: item.module, base: a, target: b });
  }
  if (modules.length > java.length) warnings.push('本次只扫描一个 Java 模块，请切换模块核对其他源码');
  if (!entries.some(e => e.kind === 'contract')) warnings.push('未找到常规命名的 OpenAPI 或 Swagger 文件');
  if (!entries.some(e => e.action) && !modules.length) warnings.push('未识别可直接分析的版本对，请指定契约或补充需求依据');
  return { projectId, base, target, catalog: { version, count: catalog.cases.length },
    entries, modules, java, warnings, execution: 'NOT_RUN' };
}
