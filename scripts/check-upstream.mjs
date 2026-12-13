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
writeFileSync(path, JSON.stringify(results.slice().reverse()));
const linked = await attachUpstream(dir, samples);
assert.equal(linked[0].upstream.source, 'upstream-abc123');
assert.equal(linked[0].upstream.issue, samples[0].target);
writeFileSync(path, '[]');
assert.ok((await attachUpstream(dir, samples)).every(s => s.upstreamWarning && !s.upstream));
console.log('Verified local and reference evidence, mismatched identities and damaged archives.');
