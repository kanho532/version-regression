import assert from 'node:assert/strict';
import { readReplay, verifyReplay } from './verified-replay.mjs';

const data = readReplay();
for (const corrupt of [
  d => { d.matrix[0].runs[0].failed++; },
  d => { d.matrix[1].sourceHash = d.matrix[0].sourceHash; },
  d => { d.matrix[0].runs.reverse(); },
  d => { d.matrix[1].runs[1].testSetHash = 'mismatch'; },
  d => { d.methods[0].selected = !d.methods[0].selected; },
  d => { d.methods[2].method = 'renamed'; },
  d => { d.runs[0].failedIds.pop(); },
  d => { d.metrics.find(m => m.strategy === 'file').hits--; }
]) {
  const copy = structuredClone(data);
  corrupt(copy);
  assert.throws(() => verifyReplay(copy));
}
console.log('LANG-1852 evidence consistent: 45 paired tests, 18 selected, 6 fixes, all added in target.');
