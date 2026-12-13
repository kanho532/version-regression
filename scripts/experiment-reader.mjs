import { attachUpstream } from './upstream-reader.mjs';
import { readdir, readFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { root } from './runtime.mjs';

const directory = join(root, '.local', 'experiments');
const valid = /^((batch|dispatch|lang)-[A-Za-z0-9]{6}|junit-[a-f0-9-]{36})$/;
const ids = z.array(z.string());
const metric = z.number().min(0).max(1).nullable();
const rows = z.array(z.object({
  strategy: z.string(), selected: ids, missed: ids, extra: ids,
  recall: metric, precision: metric, reduction: metric
})).nonempty();
const version = { base: z.string(), target: z.string(), baseSha: z.string(), targetSha: z.string() };
const labels = z.array(z.object({ ...version, rows, relevant: ids, reason: z.string(), warnings: z.number() })).nonempty();
const dispatch = z.array(z.object({
  ...version, rows, relevant: ids, outsideJavaScope: z.number().int().nonnegative(),
  serviceChanges: z.array(z.object({ path: z.string(), before: ids, after: ids, affectedProviders: ids })).optional(),
  observations: z.array(z.object({ id: z.string(), expected: z.number(), before: z.number(), after: z.number() })),
  paths: z.array(z.object({ id: z.string(), side: z.enum(['BASE', 'TARGET']),
    edges: z.array(z.object({ from: z.string(), to: z.string(), kind: z.string(), path: z.string(), line: z.number() }))
  }))
})).nonempty();
const lang = z.array(z.object({
  ...version, rows, relevant: ids, warnings: z.number().int().nonnegative(),
  observations: z.array(z.object({ id: z.string(), expected: z.string(), before: z.string(), after: z.string() })).length(6)
})).length(3);
const execution = z.object({
  runs: z.array(z.object({ target: z.string(), sha: z.string(), runId: z.string() })),
  comparisons: z.array(z.object({ baseRun: z.string(), targetRun: z.string(), regressions: ids, repaired: ids, rows })).nonempty()
});

async function fileInfo(id) {
  if (!valid.test(id) || !(await lstat(join(directory, id))).isDirectory()) throw Error('无效实验编号');
  const path = join(directory, id, id.startsWith('batch-') ? 'results.json' : 'execution.json');
  const stat = await lstat(path);
  if (!stat.isFile()) throw Error('实验文件不可用');
  return { path, time: stat.mtime };
}

export async function experiments() {
  const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const batches = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !valid.test(entry.name)) continue;
    try {
      const { time } = await fileInfo(entry.name);
      const kind = entry.name.startsWith('lang-') ? 'LANG' : entry.name.startsWith('dispatch-') ? 'DISPATCH' : entry.name.startsWith('junit-') ? 'JUNIT' : 'LABELED';
      batches.push({ id: entry.name, time, kind });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return batches.sort((a, b) => b.time - a.time);
}

export async function comparison(id) {
  const { path } = await fileInfo(id);
  const data = JSON.parse(await readFile(path, 'utf8'));
  if (id.startsWith('lang-')) return attachUpstream(join(directory, id), lang.parse(data).map(item => ({ ...item, basis: 'FIXES' })));
  if (id.startsWith('batch-')) return labels.parse(data);
  if (id.startsWith('dispatch-')) return dispatch.parse(data);
  const { runs, comparisons } = execution.parse(data);
  return comparisons.map(({ baseRun, targetRun, regressions, repaired, rows }) => {
    const before = runs.find(r => r.runId === baseRun);
    const after = runs.find(r => r.runId === targetRun);
    if (!before || !after) throw Error('实验缺少关联运行');
    return { base: before.target, target: after.target, baseSha: before.sha, targetSha: after.sha,
      relevant: regressions, repaired, baseRun, targetRun, rows };
  });
}
