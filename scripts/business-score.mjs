import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { designs, digest } from './business-design.mjs';
import { keys, faults, triggers, experiment } from './business-protocol.mjs';
import { PlanStore } from './plans.mjs';
import { createArchive } from './ai-archive.mjs';

const load = (dir, name) => JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'));
const arms = ['grid', 'model', 'combined'];

export function auditStudy(directory, inputsDir) {
  const input = designs(inputsDir);
  const { batch, saved, experiment: id } = load(directory, 'study');
  assert.equal(id, experiment);
  assert.equal(batch, digest(saved.map(({ elapsed, runId, ...item }) => item)));
  const totals = { batch, existingCatalog: 'UNEXECUTED', models: {}, executionMs: 0, observations: 0,
    comparisons: 0, outcomes: {}, projects: {} };
  const seen = new Set();
  const archive = createArchive(directory);
  const empty = () => ({ inputs: 0, detected: [], missed: [], noTrigger: [], weakOracle: [],
    healthy: 0, falseAlarms: 0, uncertain: 0 });
  for (const arm of arms) totals[arm] = empty();
  const expectedCases = new Set();
  for (const key of keys) {
    const { trace } = load(inputsDir, key);
    totals.models[key] = { model: trace.model, firstAccepted: trace.attempts[0].accepted, rounds: trace.attempts.length,
      usage: trace.usage, durationMs: trace.durationMs };
    const project = totals.projects[key] = {};
    for (const arm of arms) project[arm] = empty();
    for (const fault of faults(key)) for (const c of input[key].rows) expectedCases.add(fault + '/' + c.id);
  }
  const records = new Map();
  for (const { key, kind, fault, planId, runId, elapsed } of saved) {
    assert.equal(kind, key === 'parking' ? 'contract' : 'page');
    const design = input[key];
    const plan = new PlanStore(join(directory, kind + '-plans')).read(planId);
    const run = new PlanStore(join(directory, kind + '-runs')).read(runId);
    assert.equal(plan.modelTrace, design.modelTrace);
    assert.equal(plan.fault, fault);
    assert.equal(run.batch, batch);
    assert.equal(run.elapsed, elapsed);
    assert.ok(Number.isSafeInteger(elapsed) && elapsed >= 0);
    totals.executionMs += elapsed;
    const detail = archive.detail({ kind, planId, runId });
    assert.deepEqual(detail.run.warnings, []);
    assert.deepEqual(detail.versions.map(v => v.sha), [design.versions.base, design.versions[fault]]);
    for (const [index, row] of detail.run.rows.entries()) {
      const ref = fault + '/' + row.id;
      assert.ok(expectedCases.delete(ref), '重复或未知用例 ' + ref);
      const item = detail.cases[index];
      const { origin, ...test } = design.rows.find(c => c.id === row.id);
      assert.deepEqual(plan.plan.cases[index], test);
      assert.deepEqual(plan.origins[index], { id: row.id, ...origin });
      const steps = [row.base, row.baseRepeat, row.target, row.repeat].filter(Boolean);
      if (kind === 'contract') {
        assert.equal(item.steps[0].resource, '/parking/availability?hour=' + item.input.hour);
        assert.deepEqual(item.oracle.properties.freeSpaces, { type: 'integer', minimum: 0, maximum: 120 });
        for (const s of steps) {
          assert.ok(!seen.has(s.attemptId));
          seen.add(s.attemptId);
          if (['PASS', 'FAIL'].includes(s.status)) {
            const check = s.checks.at(-1);
            assert.equal(check.field, 'freeSpaces');
            const n = check.observed.value;
            assert.equal(s.status === 'PASS', Number.isInteger(n) && n >= 0 && n <= 120);
          }
        }
      } else {
        assert.equal(item.oracle.expected, String(50 * item.input.adult + 20 * item.input.child));
      }
      totals.observations += steps.length;
      totals.comparisons++;
      totals.outcomes[row.change] = (totals.outcomes[row.change] ?? 0) + 1;
      records.set(ref, row);
    }
  }
  assert.equal(expectedCases.size, 0);
  for (const key of keys) {
    for (const arm of arms) {
      const metric = totals.projects[key][arm];
      const cases = input[key].rows.filter(c => c.origin[arm]);
      if (!cases.length) throw Error('策略未运行，不能计算检出率');
      metric.inputs = cases.length;
      for (const c of cases) {
        const baselines = faults(key).flatMap(f => {
          const row = records.get(f + '/' + c.id);
          return [row.base, row.baseRepeat].filter(Boolean);
        });
        const matchesKnown = sample => key === 'parking'
          ? sample.checks.at(-1)?.observed?.value === 110 - 2 * c.input.hour
          : sample.actual === String(50 * c.input.adult + 20 * c.input.child);
        if (baselines.every(b => ['PASS', 'FAIL'].includes(b.status) && matchesKnown(b))) {
          metric.healthy++;
          if (baselines.some(b => b.status === 'FAIL')) metric.falseAlarms++;
        } else metric.uncertain++;
      }
      for (const fault of faults(key)) {
        const triggered = cases.filter(c => triggers(fault, c.input));
        const hit = triggered.some(c => records.get(fault + '/' + c.id).change === 'NEW_FAILURE');
        metric[hit ? 'detected' : 'missed'].push(fault);
        if (!triggered.length) metric.noTrigger.push(fault);
        if (fault === 'P3' && triggered.some(c => {
          const row = records.get(fault + '/' + c.id);
          const wrong = s => s.checks.at(-1)?.observed?.value === 65;
          return row.change === 'STILL_PASSING' && wrong(row.target) && wrong(row.repeat);
        })) metric.weakOracle.push(fault);
      }
      for (const [field, value] of Object.entries(metric)) {
        if (Array.isArray(value)) totals[arm][field].push(...value);
        else totals[arm][field] += value;
      }
    }
  }
  // Omit volatile timing, process IDs and pixel hashes when comparing across machines.
  // The original evidence for each execution is still integrity checked by createArchive.
  totals.observationDigest = digest([...records].map(([ref, row]) => [
    ref, row.change, ...['base', 'baseRepeat', 'target', 'repeat'].map(key => {
      const sample = row[key];
      return sample ? [sample.status, sample.actual ?? sample.checks] : null;
    })
  ]));
  return totals;
}
