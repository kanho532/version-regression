import { jupiterEvidence } from './jupiter-evidence.mjs';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachUpstream, validateUpstream } from './upstream-reader.mjs';

const read = name => JSON.parse(readFileSync('fixtures/commons-lang/' + name + '.json'));
const samples = read('execution');
const results = read('upstream');
const dir = mkdtempSync(join(tmpdir(), 'check-upstream-'));
assert.equal((await attachUpstream(dir, samples))[0].upstream.source, 'REFERENCE');
for (const change of [
  r => r.sha = 'a'.repeat(40),
  r => r.testSetHash = 'b'.repeat(64),
  r => r.failedIds[1] = r.failedIds[0],
  r => r.passed++,
  r => r.failedIds[0] = 'wrong method'
]) {
  const invalid = structuredClone(results);
  change(invalid[0].runs[0]);
  assert.throws(() => validateUpstream(samples, invalid));
}
const local = join(dir, 'upstream-abc123');
mkdirSync(local);
const path = join(local, 'results.json');
writeFileSync(path, JSON.stringify(results));
assert.ok((await attachUpstream(dir, samples)).every(s => s.upstreamWarning));
const xml = (id, failed) => '<testsuite tests="1" skipped="0" failures="' + Number(failed) + '" errors="0">' +
  '<testcase>' + (failed ? '<failure/>' : '') + '<system-out><![CDATA[unique-id: ' + id +
  '\n<failure>log only</failure>]]></system-out></testcase></testsuite>';
for (const item of results) {
  const id = item.runs[0].failedIds[0];
  for (const [i, row] of item.runs.entries()) {
    const folder = join(local, item.issue + '-sample', row.sha);
    mkdirSync(folder, { recursive: true });
    const content = xml(id, i === 0);
    writeFileSync(join(folder, 'TEST-junit-jupiter.xml'), content);
    Object.assign(row, jupiterEvidence(content, item.suite), { passed: i });
  }
}
writeFileSync(path, JSON.stringify(results.slice().reverse()));
const linked = await attachUpstream(dir, samples);
assert.equal(linked[0].upstream.source, 'upstream-abc123');
assert.equal(linked[0].upstream.issue, samples[0].target);
assert.equal(linked[0].upstream.xmlVerified, true);
const first = results[0];
const file = join(local, first.issue + '-sample', first.runs[0].sha, 'TEST-junit-jupiter.xml');
writeFileSync(file, xml(first.runs[0].failedIds[0] + '/changed', true));
assert.ok((await attachUpstream(dir, samples)).every(s => s.upstreamWarning && !s.upstream));
assert.throws(() => jupiterEvidence('<!DOCTYPE x><testsuite/>', first.suite), /DOCTYPE/);
writeFileSync(path, '[]');
assert.ok((await attachUpstream(dir, samples)).every(s => s.upstreamWarning && !s.upstream));
console.log('Verified local and reference evidence, mismatched identities and damaged archives.');
