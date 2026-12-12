import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createFixture } from './create-fixture.mjs';
import { root, analyze, writeJson } from './runtime.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const ratio = (n, d) => d ? n / d : null;
const unique = list => new Set(list).size === list.length;
const valid = s => typeof s === 'string' && s.trim();

export function evaluate(report, ids, relevant) {
  const matching = predicate => report.recommendations.filter(r => r.reasons.some(predicate)).map(r => r.caseId);
  const strategies = {
    full: ids,
    file: report.fileBaseline,
    direct: matching(r => r.distance === 0),
    target3: matching(r => r.side === 'TARGET'),
    dual1: matching(r => r.distance <= 1),
    dual2: matching(r => r.distance <= 2),
    dual3: matching(() => true)
  };
  const expected = new Set(relevant);
  return Object.entries(strategies).map(([strategy, selected]) => {
    const found = new Set(selected);
    const missed = relevant.filter(id => !found.has(id));
    const extra = selected.filter(id => !expected.has(id));
    const hits = relevant.length - missed.length;
    return { strategy, selected, missed, extra, hits,
      recall: ratio(hits, relevant.length), precision: ratio(hits, selected.length),
      reduction: ratio(ids.length - selected.length, ids.length) };
  });
}

export function experiment(repo, catalog, samples) {
  const ids = catalog.cases.map(c => c.id);
  if (!ids.length || !ids.every(valid) || !unique(ids)) throw Error('Invalid catalog IDs');
  if (!Array.isArray(samples) || !samples.length) throw Error('Missing samples');
  for (const s of samples) {
    if (![s.base, s.target, s.reason].every(valid) || !Array.isArray(s.relevant)
        || !unique(s.relevant) || !s.relevant.every(id => ids.includes(id))) {
      throw Error('Invalid sample: ' + JSON.stringify(s));
    }
  }
  const parent = join(root, '.local', 'experiments');
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, 'batch-'));
  const snapshot = join(dir, 'catalog.json');
  writeJson(snapshot, catalog);
  writeJson(join(dir, 'samples.json'), samples);
  const csv = ['sample,baseSha,targetSha,strategy,total,relevant,selected,hits,missed,extra,recall,precision,reduction,diagnostics'];
  const results = samples.map((sample, index) => {
    const report = analyze(repo, sample.base, sample.target, 3, snapshot);
    const { baseSha, targetSha, diagnostics } = report;
    const warnings = Object.values(diagnostics).flat().length;
    const rows = evaluate(report, ids, sample.relevant);
    writeJson(join(dir, 'analysis-' + (index + 1) + '.json'), report);
    for (const r of rows) {
      csv.push([index + 1, baseSha, targetSha, r.strategy, ids.length, sample.relevant.length,
        r.selected.length, r.hits, r.missed.length, r.extra.length, r.recall, r.precision, r.reduction, warnings].join(','));
    }
    return { ...sample, baseSha, targetSha, warnings, rows };
  });
  writeJson(join(dir, 'results.json'), results);
  writeFileSync(join(dir, 'metrics.csv'), csv.join('\r\n') + '\r\n');
  return dir;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (![0, 3].includes(args.length)) throw Error('Usage: npm run experiment -- <repo> <catalog.json> <samples.json>');
  const [repo, catalog, samples] = args.length ? args.map(p => resolve(p)) :
    [createFixture(), join(root, 'fixtures/catalog.json'), join(root, 'fixtures/samples.json')];
  console.log(experiment(repo, read(catalog), read(samples)));
}
