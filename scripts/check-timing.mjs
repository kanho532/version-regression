import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { history } from './history.mjs';
import { compareTiming } from './timing.mjs';

const batch = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const archive = history();
const report = compareTiming(batch, archive);
assert.deepEqual(report.rounds.map(r => r.firstStrategy), ['PLAN', 'ADDITIONAL']);
for (const round of report.rounds) {
  assert.equal(round.firstDeltaMs, round.scheduledFirstMs - round.originalFirstMs);
  assert.equal(round.totalDeltaMs, round.scheduledTotalMs - round.originalTotalMs);
}
function reject(change) {
  const copy = structuredClone(batch);
  change(copy, copy.trials[0]);
  assert.throws(() => compareTiming(copy, archive), assert.AssertionError);
}
reject(data => { data.complete = false; });
reject(data => { data.trials.pop(); });
reject((data, first) => { first.runId = data.trials[3].runId; });
reject(data => { data.trials.reverse(); });
reject((data, first) => { first.steps.reverse(); });
reject((data, first) => { first.steps[1].startMs = first.steps[0].endMs - 1; });
reject((data, first) => { first.steps[0].junitHash = '0'.repeat(64); });
reject((data, first) => { first.steps[0].revision++; });
reject((data, first) => { first.totalMs = 0; });
reject((data, first) => { first.firstFailureMs++; });
console.log('Verified paired timing reports, order, archive bindings and invalid measurements.');
