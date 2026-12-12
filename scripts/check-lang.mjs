import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { comparison, experiments } from './experiment-reader.mjs';
import { evaluate } from './experiment.mjs';
import { root } from './runtime.mjs';

const id = process.argv[2] ?? (await experiments()).find(b => b.kind === 'LANG')?.id;
if (!id || !/^lang-[A-Za-z0-9]{6}$/.test(id)) throw Error('请先运行 npm run experiment:lang');
const dir = join(root, '.local', 'experiments', id);
const read = (...path) => readFileSync(join(dir, ...path), 'utf8');
const samples = await comparison(id);
const ids = JSON.parse(read('catalog.json')).cases.map(c => c.id);
const csv = ['issue,base,target,strategy,checks,selected,fixes,hits,recall,precision,reduction,baseDiagnostics,targetDiagnostics,outsideJavaScope'];
for (const [i, sample] of samples.entries()) {
  const { baseSha, targetSha, target, observations, relevant } = sample;
  assert.equal(sample.basis, 'FIXES');
  assert.equal(target, ['LANG-1848', 'LANG-1844', 'LANG-1849'][i]);
  assert.deepEqual(relevant, [['primitive'], ['skip'], ['index']][i]);
  assert.deepEqual(observations.map(o => o.id), ids);
  for (const [sha, column] of [[baseSha, 'before'], [targetSha, 'after']]) {
    assert.match(sha, /^[a-f0-9]{40}$/);
    assert.deepEqual(read(sha, 'observations.tsv').trim().split(/\r?\n/).map(s => s.split('\t')),
      observations.map(o => [o.id, o.expected, o[column]]));
  }
  assert.deepEqual(observations.filter(o => o.before !== o.expected && o.after === o.expected).map(o => o.id), relevant);
  const analysis = JSON.parse(read(target + '.json'));
  assert.equal(analysis.baseSha, baseSha);
  assert.equal(analysis.targetSha, targetSha);
  assert.ok(analysis.baseTests.methods.length && analysis.targetTests.methods.length);
  const rows = evaluate(analysis, ids, relevant);
  assert.deepEqual(rows.map(({ hits, ...row }) => row), sample.rows);
  const { base, target: diagnostics, outsideJavaScope } = analysis.diagnostics;
  for (const r of rows) csv.push([target, baseSha, targetSha, r.strategy, ids.length, r.selected.length,
    relevant.length, r.hits, r.recall, r.precision, r.reduction, base.length, diagnostics.length, outsideJavaScope.length].join(','));
}
writeFileSync(join(dir, 'metrics.csv'), csv.join('\r\n') + '\r\n');
console.log('Verified 36 observations and 21 strategy comparisons in', id);
