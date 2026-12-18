import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtempSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { assemble, pinned, keys, faults, ticketRules, folder, experiment } from './business-protocol.mjs';
import { designs, digest } from './business-design.mjs';
import { httpPair, runPair } from './http-pair.mjs';
import { pageRevision, pageProfile } from './page-profile.mjs';
import { pageManifest, runPagePair } from './page-runner.mjs';
import { freezeContract } from './contract-review.mjs';
import { createArchive } from './ai-archive.mjs';
import { PlanStore } from './plans.mjs';
import { root, writeJson } from './runtime.mjs';

const args = process.argv.slice(2);
const frozenInputs = args[0] === '--frozen';
if (frozenInputs) args.shift();
if (args.length && (args.length !== 2 || args[0] !== '--approve')) throw Error('参数应为 [--frozen] [--approve 摘要]');
const approval = args[1];
const inputFolder = frozenInputs ? join(root, 'fixtures/business-study') : folder;
const reviewPath = join(folder, frozenInputs ? 'frozen-review.json' : 'review.json');
const inputs = designs(inputFolder);
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
const materials = [];
const prepared = [];
const sources = [];
try {
  for (const key of keys) {
    const { repo, versions, close } = assemble(key);
    sources.push(close);
    assert.deepEqual(versions, pinned[key]);
    const { result: { profile: reference } } = JSON.parse(readFileSync(join(inputFolder, key + '.json'), 'utf8'));
    const page = key === 'museum', kind = page ? 'page' : 'contract';
    const { rows, modelTrace } = inputs[key];
    for (const fault of faults(key)) {
      const base = versions.base, target = versions[fault];
      const files = page ? [base, target].map(sha => pageRevision(repo, sha, 'tickets.html'))
        : httpPair({ repo, base, target, entry: 'parking.mjs' });
      const profile = page ? await pageProfile(browser, files, ticketRules) : files.profile;
      assert.deepEqual(profile.operations, reference.operations);
      assert.deepEqual(profile.skipped, []);
      assert.deepEqual(profile.versions[0], reference.versions[0]);
      for (let offset = 0; offset < rows.length; offset += 24) {
        const chunk = rows.slice(offset, offset + 24);
        const draft = { version: 1, source: 'STUDY', experiment, fault, modelTrace, profile,
          origins: chunk.map(c => ({ id: c.id, ...c.origin })),
          plan: { objective: key + ' / ' + fault + ' 第 ' + (offset / 24 + 1) + ' 批',
            cases: chunk.map(({ origin, ...c }) => c) } };
        const frozen = page ? { ...draft, manifest: pageManifest(draft, profile) } : freezeContract(draft);
        const item = { key, fault, kind, planId: digest(frozen) };
        materials.push(item);
        prepared.push({ item, frozen, files });
      }
    }
  }
  const batch = digest(materials);
  if (!approval) {
    writeJson(reviewPath, { batch, plans: prepared.map(({ item, frozen }) => ({ ...item, frozen })) });
    for (const key of keys) console.log(key, JSON.stringify(inputs[key].rows.map(c => [c.input, Object.keys(c.origin)])));
    console.log('Review:', reviewPath, 'batch:', batch);
  } else {
    assert.equal(approval, batch, '审批批次变化');
    const review = JSON.parse(readFileSync(reviewPath, 'utf8'));
    assert.deepEqual(review, { batch, plans: prepared.map(({ item, frozen }) => ({ ...item, frozen })) });
    const archive = mkdtempSync(join(folder, 'evidence-'));
    console.log('Evidence:', archive);
    const saved = [];
    for (const { item, frozen, files } of prepared) {
      const { kind, planId, key, fault } = item;
      const plan = new PlanStore(join(archive, kind + '-plans')).save(frozen);
      assert.equal(plan.planId, planId);
      const start = Date.now();
      const result = kind === 'page'
        ? await runPagePair(browser, files, plan.profile, plan, join(archive, 'page-evidence'), { frozenStudy: true })
        : await runPair(plan, files, { approve: planId, trustCode: true });
      const elapsed = Date.now() - start;
      const { planId: runId } = new PlanStore(join(archive, kind + '-runs')).save({
        approvedPlan: planId, batch, trustedCode: true, time: new Date().toISOString(), elapsed, result
      });
      const detail = createArchive(archive).detail({ kind, planId, runId });
      assert.deepEqual(detail.run.warnings, []);
      saved.push({ ...item, runId, elapsed });
      console.log(key, fault, detail.run.rows.length, 'rows,', elapsed, 'ms', runId);
    }
    writeJson(join(archive, 'study.json'), { experiment, batch, saved });
  }
} finally {
  await browser.close();
  for (const close of sources) close();
}
