import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { generatedArchive, root } from './runtime.mjs';
import { readTrace } from './plan-trace.mjs';

function collectSources() {
  const sources = [];
  const seen = new Set();
  const add = (id, label, folder) => {
    const dir = join(folder, 'model-traces');
    if (seen.has(dir) || !existsSync(dir)) return;
    seen.add(dir);
    sources.push({ id, label, folder, dir });
  };
  add('active', '当前工作台归档', generatedArchive());
  add('local-default', '本机默认归档', join(root, '.local'));
  const scanRoots = [
    [join(root, '.local/d4j-codec-blind'), 'Defects4J Codec 盲测'],
    [join(root, '.local/junit-agent-study'), 'Defects4J Csv/Cli 盲测'],
    [join(root, 'fixtures/java-agent'), '内置样本 · JUnit Agent'],
    [join(root, 'fixtures/junit-author'), '内置样本 · JUnit Author']
  ];
  for (const [base, prefix] of scanRoots) {
    if (!existsSync(base)) continue;
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const direct = join(base, entry.name);
      const archived = join(direct, 'archive');
      if (existsSync(join(archived, 'model-traces'))) {
        add(relative(root, archived).replaceAll('\\', '/'), prefix + ' · ' + entry.name, archived);
      } else if (existsSync(join(direct, 'model-traces'))) {
        add(relative(root, direct).replaceAll('\\', '/'), prefix + ' · ' + entry.name, direct);
      }
    }
  }
  return sources;
}

export function listModelLogs({ source = '', provider = '', outcome = '', search = '', limit = 100 } = {}) {
  const sources = collectSources();
  const needle = search.trim().toLowerCase();
  const rows = [];
  const warnings = [];
  for (const item of sources) {
    if (source && item.id !== source) continue;
    for (const file of readdirSync(item.dir)) {
      if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
      const traceId = file.slice(0, -5);
      try {
        const trace = readTrace(traceId, item.folder);
        if (provider && trace.provider !== provider) continue;
        if (outcome && trace.outcome !== outcome) continue;
        const hasRequest = existsSync(join(item.dir, traceId + '.request.json'));
        const preview = (trace.replies.find(Boolean) || '').slice(0, 140).replace(/\s+/g, ' ');
        if (needle && ![traceId, item.label, trace.model, trace.provider, trace.outcome, preview]
          .some(v => String(v || '').toLowerCase().includes(needle))) continue;
        rows.push({
          traceId,
          source: item.id,
          sourceLabel: item.label,
          time: trace.time,
          durationMs: trace.durationMs,
          provider: trace.provider,
          model: trace.attempts.at(-1)?.returnedModel || trace.model,
          outcome: trace.outcome,
          rounds: trace.attempts.length,
          usage: trace.usage || {},
          hasRequest,
          preview
        });
      } catch (error) {
        warnings.push({ source: item.id, traceId, message: error.message });
      }
    }
  }
  rows.sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')) || a.traceId.localeCompare(b.traceId));
  return {
    total: rows.length,
    sources: sources.map(({ id, label }) => ({ id, label })),
    logs: rows.slice(0, Math.min(Math.max(Number(limit) || 100, 1), 300)),
    warnings
  };
}

export function readModelLog({ traceId, source = '' } = {}) {
  if (!/^[a-f0-9]{64}$/.test(traceId || '')) throw Error('模型记录编号无效');
  const sources = collectSources();
  const candidates = source ? sources.filter(s => s.id === source) : sources;
  for (const item of candidates) {
    const file = join(item.dir, traceId + '.json');
    if (!existsSync(file)) continue;
    const trace = readTrace(traceId, item.folder);
    const reqFile = join(item.dir, traceId + '.request.json');
    let request = null;
    if (existsSync(reqFile)) {
      try { request = JSON.parse(readFileSync(reqFile, 'utf8')); } catch { request = null; }
    }
    return {
      traceId,
      source: item.id,
      sourceLabel: item.label,
      trace,
      request
    };
  }
  throw Error('找不到对应的 API 调用记录');
}
