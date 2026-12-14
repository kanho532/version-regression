import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './runtime.mjs';
import { auditStudy } from './business-score.mjs';
import { designs } from './business-design.mjs';
import { triggers } from './business-protocol.mjs';
import { read, score } from './scalar-evidence.mjs';
import { readReplay } from './verified-replay.mjs';
import { createArchive } from './ai-archive.mjs';

const folder = join(root, 'fixtures/business-study');
const directory = join(folder, 'evidence');
const load = path => JSON.parse(readFileSync(join(folder, path + '.json'), 'utf8'));
const labels = {
  P1: '零点余位为负数', P2: '7 时余位变成文本', P3: '23 时多报一个空位',
  M1: '十张成人票少收一张', M2: '单买三张成人票被免单', M3: '两类票同购多收十元'
};

export function studyData({ fault } = {}, includeImages = false) {
  const summary = auditStudy(directory, folder);
  assert.deepEqual(summary, load('summary'));
  const archive = createArchive(directory);
  const inputs = designs(folder);
  const images = {};
  const results = [];
  for (const { key, kind, fault: code, planId, runId, elapsed } of load('evidence/study').saved) {
    if (fault && code !== fault) continue;
    const data = archive.detail({ kind, planId, runId });
    const rows = data.run.rows.map((row, i) => {
      const { input, origin } = inputs[key].rows.find(item => item.id === row.id);
      const observed = {};
      for (const stage of ['base', 'baseRepeat', 'target', 'repeat']) {
        const sample = row[stage];
        if (!sample) continue;
        const name = sample.evidence;
        if (includeImages && name && !images[name])
          images[name] = 'data:image/png;base64,' + archive.image({ runId, name }).toString('base64');
        const last = sample.checks?.at(-1)?.observed;
        observed[stage] = { value: sample.actual ?? last?.value ?? last?.type ?? sample.status,
          status: sample.status, image: name, durationMs: sample.durationMs };
      }
      const triggered = triggers(code, input);
      const weak = code === 'P3' && triggered && summary.combined.weakOracle.includes(code);
      return { id: row.id, input, origin, observed, triggered, change: row.change,
        expected: kind === 'page' ? data.cases[i].oracle.expected : '整数 0 至 120',
        verdict: weak ? 'MISSED' : row.change };
    });
    results.push({ key, code, title: labels[code], planId, runId, elapsed, versions: data.versions, rows });
  }
  if (!results.length) throw Error('未知实验编号');
  const original = read('results');
  const scalar = score(original);
  assert.deepEqual(scalar, original.summary);
  const upstream = readReplay();
  return { mode: 'ARCHIVED', summary, scalar, results, images,
    drafts: Object.fromEntries(Object.keys(inputs).map(key => [key, load(key).result.plan])),
    upstream: { issue: upstream.issue, suite: upstream.suite, commits: upstream.runs.map(r => r.sha),
      failed: upstream.methods.filter(m => m.failed).map(m => m.method) } };
}

export function studyReport() {
  const asset = file => readFileSync(join(root, 'web', file), 'utf8').replaceAll('\r\n', '\n');
  const js = asset('study.js');
  assert.doesNotMatch(js, /<\/script/i);
  const hash = createHash('sha256').update(js).digest('base64');
  const data = JSON.stringify(studyData({}, true)).replaceAll('<', '\\u003c');
  return asset('study.html').replace('SCRIPT_HASH', () => hash).replace('STUDY_DATA', () => data)
    .replace('STUDY_SCRIPT', () => js);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = process.argv[2] || 'study-report.html';
  if (!/\.html$/i.test(path)) throw Error('需要一个新的 .html 路径');
  writeFileSync(path, studyReport(), { flag: 'wx' });
  console.log(path);
}
