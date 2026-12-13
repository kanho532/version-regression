import { jupiterEvidence } from './jupiter-evidence.mjs';
import assert from 'node:assert/strict';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { root } from './runtime.mjs';

const count = z.number().int().nonnegative();
const run = z.object({
  sha: z.string().regex(/^[a-f0-9]{40}$/), testSetHash: z.string().regex(/^[a-f0-9]{64}$/),
  started: count.positive(), passed: count, failed: count, skipped: z.literal(0), aborted: z.literal(0),
  failedIds: z.array(z.string())
}).refine(r => r.started === r.passed + r.failed && r.failed === r.failedIds.length &&
  new Set(r.failedIds).size === r.failed);
const schema = z.array(z.object({
  issue: z.string(), suite: z.string().min(1), method: z.string().min(1), runs: z.tuple([run, run])
})).length(3);

export function validateUpstream(samples, input) {
  const data = schema.parse(input);
  if (samples.length !== 3 || new Set(samples.map(s => s.target)).size !== 3) throw Error('样本编号不唯一');
  return samples.map(sample => {
    const entry = data.find(e => e.issue === sample.target);
    if (!entry) throw Error('缺少对应问题');
    const [before, after] = entry.runs;
    if (before.sha !== sample.baseSha || after.sha !== sample.targetSha ||
        before.started !== after.started || before.testSetHash !== after.testSetHash ||
        !before.failed || after.failed || !before.failedIds.every(id =>
          id.startsWith('[engine:junit-jupiter]/[class:' + entry.suite + ']/') && id.includes(':' + entry.method + '('))) {
      throw Error('提交、测试集合或失败方法不匹配');
    }
    return entry;
  });
}

export async function attachUpstream(dir, samples) {
  const candidates = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^upstream-[a-zA-Z0-9]{6}$/.test(entry.name)) continue;
    const path = join(dir, entry.name, 'results.json');
    const stat = await lstat(path).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (stat?.isFile()) candidates.push({ path, time: stat.mtimeMs, name: entry.name });
  }
  const latest = candidates.sort((a, b) => b.time - a.time || a.name.localeCompare(b.name))[0];
  const path = latest?.path ?? join(root, 'fixtures/commons-lang/upstream.json');
  try {
    const evidence = validateUpstream(samples, JSON.parse(await readFile(path, 'utf8')));
    if (latest) {
      const folder = join(dir, latest.name);
      const children = await readdir(folder, { withFileTypes: true });
      for (const entry of evidence) {
        const matches = children.filter(d => d.isDirectory() && d.name.startsWith(entry.issue + '-'));
        assert.equal(matches.length, 1);
        for (const { sha, started, failed, failedIds, testSetHash } of entry.runs) {
          const run = join(folder, matches[0].name, sha);
          assert.ok((await lstat(run)).isDirectory());
          const xml = join(run, 'TEST-junit-jupiter.xml');
          assert.ok((await lstat(xml)).isFile());
          assert.deepEqual(jupiterEvidence(await readFile(xml, 'utf8'), entry.suite),
            { started, failed, failedIds, testSetHash });
        }
      }
    }
    return samples.map((item, i) => ({ ...item, upstream: { ...evidence[i], xmlVerified: Boolean(latest), source: latest?.name ?? 'REFERENCE' } }));
  } catch {
    return samples.map(item => ({ ...item, upstreamWarning: '上游复验摘要或 XML 未通过核对，已隐藏。请重新运行 test:lang-upstream。' }));
  }
}
