import assert from 'node:assert/strict';
import { existsSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { httpPair } from './http-pair.mjs';
import { pageRevision, pageProfile } from './page-profile.mjs';
import { generate, modelInput } from './contract-planner.mjs';
import { deepseekConfig } from './deepseek-plan.mjs';
import { readTrace } from './plan-trace.mjs';
import { fingerprint } from './plan-format.mjs';
import { assemble, pinned, faults, keys, ticketRules, folder, strategies, experiment } from './business-protocol.mjs';

const live = process.argv[2] === '--allow-remote';
for (const key of keys) {
  const { repo, versions, close } = assemble(key);
  try {
    assert.deepEqual(versions, pinned[key]);
    const file = join(folder, key + '.json');
    if (existsSync(file)) {
      console.log('首轮记录已存在，跳过', key, fingerprint(readFileSync(file)));
      continue;
    }
    const base = versions.base, target = versions[faults(key)[0]];
    let profile;
    if (key === 'parking') {
      profile = httpPair({ repo, base, target, entry: 'parking.mjs' }).profile;
    } else {
      const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
      try {
        const pair = [base, target].map(sha => pageRevision(repo, sha, 'tickets.html'));
        profile = await pageProfile(browser, pair, ticketRules);
      } finally {
        await browser.close();
      }
    }
    const query = modelInput(profile);
    assert.equal(profile.operations.length, 1);
    assert.deepEqual(profile.skipped, []);
    assert.doesNotMatch(JSON.stringify(query), /ticketPrice\.html|charge|free \+|coefficient|sha|fault|MUSEUM|entryHash/);
    console.log(key, JSON.stringify(query), 'grid', strategies(profile).grid.cases.length);
    if (!live) continue;
    const env = deepseekConfig({ approved: true });
    let result;
    try {
      result = await generate(profile, { env, allowRemote: true });
    } catch (e) {
      if (!e.traceId) throw e;
      result = { traceId: e.traceId, profile };
    }
    const trace = readTrace(result.traceId);
    const record = { experiment, key, versions, result, trace };
    writeFileSync(file, JSON.stringify(record, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ key, hash: fingerprint(readFileSync(file)), outcome: trace.outcome,
      rounds: trace.attempts.length, usage: trace.usage, ms: trace.durationMs, count: result.plan?.cases.length }));
  } finally {
    close();
  }
}
