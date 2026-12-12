import assert from 'node:assert/strict';
import { changedCoverage } from './coverage.mjs';

const analysis = { files: ['A', 'B'].map(name => ({ newPath: 'src/main/java/demo/' + name + '.java',
  edits: [{ newStart: 4, newEndExclusive: 7 }, { newStart: 8, newEndExclusive: 8 }] })) };
const source = '<sourcefile name="A.java"><line nr="3" mi="0" ci="1"/><line nr="4" mi="2" ci="3"/>' +
  '<line nr="5" mi="3" ci="0"/><line nr="6" mi="0" ci="0"/><line nr="7" mi="0" ci="1"/></sourcefile>';
const parse = content => changedCoverage(analysis, Buffer.from('<report><package name="demo">' + content + '</package></report>'));
const result = parse(source);
assert.deepEqual([result.total, result.hit, result.missed, result.partial, result.ratio, result.missingFiles],
  [2, 1, 1, 1, 0.5, 1]);
assert.equal(parse('<sourcefile name="A.java"/>').ratio, null);
assert.throws(() => parse(source + source), /Ambiguous/);
assert.throws(() => parse(source.replace('mi="3"', 'mi="-1"')), /counter/);
assert.throws(() => changedCoverage(analysis, Buffer.from('<!DOCTYPE report SYSTEM "unknown"><report/>')), /DOCTYPE/);
console.log('Verified changed line ranges, missing files, partial hits, ambiguous sources and invalid counters.');
