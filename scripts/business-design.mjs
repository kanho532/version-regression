import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { deepseekModel } from './deepseek-plan.mjs';
import { experiment, keys, pinned, strategies } from './business-protocol.mjs';
import { fingerprint } from './plan-format.mjs';
import { recognizePlan } from './contract-planner.mjs';

export const digest = value => fingerprint(JSON.stringify(value));

export function design(record) {
  const { result, versions, trace, key } = record;
  assert.equal(record.experiment, experiment);
  assert.deepEqual(versions, pinned[key]);
  assert.equal(digest(trace), result.traceId);
  assert.equal(trace.provider, 'DEEPSEEK');
  // The frozen first study used V4 Pro. New drafts use the current Flash alias.
  assert.ok(['deepseek-v4-pro', deepseekModel].includes(trace.model));
  if (result.plan) assert.equal(result.model, trace.model);
  assert.equal(trace.profileHash, digest(result.profile));
  assert.ok(trace.attempts.length >= 1 && trace.attempts.length <= 2);
  const { profile, plan } = result;
  for (const [i, attempt] of trace.attempts.entries()) {
    const text = trace.replies[i];
    if (text !== null) assert.equal(fingerprint(text), attempt.replyHash);
    if (!attempt.accepted) assert.throws(() => recognizePlan(profile, text));
    else {
      assert.equal(i, trace.attempts.length - 1);
      assert.deepEqual(recognizePlan(profile, text).plan, plan);
      assert.equal(trace.planHash, digest(plan));
    }
  }
  assert.equal(!!plan, trace.outcome === 'ACCEPTED');
  const groups = strategies(profile, plan);
  const rows = new Map();
  for (const [arm, proposal] of Object.entries(groups)) {
    for (const c of proposal.cases) {
      const input = Object.fromEntries(profile.operations[0].query.map(q => [q.name, c.input[q.name]]));
      const identity = JSON.stringify(input);
      if (!rows.has(identity)) rows.set(identity, { ...c, input, id: 'TC-B' + (rows.size + 1), origin: {} });
      rows.get(identity).origin[arm] = c.id;
    }
  }
  return { key, modelTrace: result.traceId, versions, rows: [...rows.values()] };
}

export function designs(folder) {
  return Object.fromEntries(keys.map(key => {
    const record = JSON.parse(readFileSync(join(folder, key + '.json'), 'utf8'));
    assert.equal(record.key, key);
    return [key, design(record)];
  }));
}
