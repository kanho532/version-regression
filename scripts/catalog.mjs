import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { root } from './runtime.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const id = z.string().regex(/^[A-Za-z0-9_-]+$/);
export const junitMethod = z.string().max(500).regex(/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*#[A-Za-z_][A-Za-z0-9_]*$/);
const entry = z.object({ id, junit: junitMethod.optional(), title: z.string().min(1), revision: z.number().int().positive().max(2147483647),
  types: z.array(z.string().min(1)).nonempty() }).strict();
const schema = z.object({ cases: z.array(entry) }).strict().refine(catalog =>
  new Set(catalog.cases.map(c => c.id)).size === catalog.cases.length, '用例编号重复');
const edit = z.object({
  junit: junitMethod.nullable().optional(),
  token: z.string().length(64), id, revision: z.number().int().nonnegative(),
  title: z.string().trim().min(1).max(300),
  types: z.array(z.string().trim().max(500).regex(/^[\p{L}_$][\p{L}\p{N}_$]*(?:\.[\p{L}_$][\p{L}\p{N}_$]*)*$/u)).nonempty()
}).strict();

export const projectKey = project => digest([project.id, resolve(root, project.repo), resolve(root, project.catalog)]);

function location(project) {
  return join(root, '.local', 'catalogs', projectKey(project));
}

export async function readCatalog(project) {
  const dir = location(project);
  const files = await readdir(dir).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const version = files.reduce((v, file) => /^\d+\.json$/.test(file) ? Math.max(v, parseInt(file, 10)) : v, 0);
  const file = version ? join(dir, version + '.json') : resolve(root, project.catalog);
  const catalog = schema.parse(JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')));
  const methods = catalog.cases.map(c => c.junit).filter(Boolean);
  if (new Set(methods).size !== methods.length) throw Error('JUnit 方法绑定重复');
  return { version, token: digest([dir, version, catalog]), catalog };
}

export async function saveCase(project, input) {
  const parsed = edit.safeParse(input);
  if (!parsed.success) throw Error('请检查编号、标题、JUnit 方法和 Java 类全限定名');
  const { token, id, revision, title, types } = parsed.data;
  const current = await readCatalog(project);
  const { cases } = current.catalog;
  const previous = cases.find(c => c.id === id);
  const conflict = '用例目录已更新或编号重复，请重新加载';
  if (current.token !== token || (previous?.revision ?? 0) !== revision) throw Error(conflict);
  const junit = parsed.data.junit === undefined ? previous?.junit : parsed.data.junit;
  if (junit && cases.some(c => c.id !== id && c.junit === junit)) throw Error('该 JUnit 方法已绑定其他用例');
  const next = entry.parse({ id, title, ...(junit ? { junit } : {}), types: [...new Set(types)].sort(), revision: revision + 1 });
  if (previous && previous.junit === next.junit && previous.title === title && JSON.stringify([...previous.types].sort()) === JSON.stringify(next.types)) {
    throw Error('用例内容未变化');
  }
  const catalog = { cases: previous ? cases.map(c => c.id === id ? next : c) : [...cases, next] };
  return publish(project, current, catalog);
}

export function proposal(method) {
  if (method.caseId || !method.targets.length) return;
  const junit = method.test;
  const row = { id: 'JU-' + digest(junit).slice(0, 16), title: junit.split('.').at(-1),
    junit, types: [...new Set(method.targets.map(t => t.type))].sort(), revision: 1 };
  if (edit.safeParse({ ...row, token: '0'.repeat(64) }).success) return row;
}

export async function appendCases(project, token, rows) {
  const current = await readCatalog(project);
  if (current.token !== token) throw Error('目录已变化，请重新扫描');
  const catalog = schema.parse({ cases: [...current.catalog.cases, ...rows] });
  const methods = catalog.cases.map(c => c.junit).filter(Boolean);
  if (!rows.length || new Set(methods).size !== methods.length) throw Error('请选择未绑定的唯一方法');
  return publish(project, current, catalog);
}

async function publish(project, current, catalog) {
  const conflict = '用例目录已更新，请重新加载';
  const dir = location(project);
  await mkdir(dir, { recursive: true });
  const temp = join(dir, randomUUID() + '.tmp');
  await writeFile(temp, JSON.stringify(catalog, null, 2), { flag: 'wx' });
  try {
    await link(temp, join(dir, (current.version + 1) + '.json'));
  } catch (error) {
    if (error.code === 'EEXIST') throw Error(conflict);
    throw error;
  } finally {
    await unlink(temp);
  }
  return readCatalog(project);
}
