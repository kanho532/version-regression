import { dependencyEvidence, sourceCheck, testIndex } from './test-source.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { changedCoverage } from './coverage.mjs';
import { coverageOrders } from './priority.mjs';
import { parseReport } from './surefire.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export function schedule(store, planId, file, strategy = 'ADDITIONAL') {
  const manifest = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const prepared = prepareSchedule(store, planId, manifest, name => readFileSync(resolve(dirname(file), name)));
  return saveSchedule(store, prepared, strategy);
}

export function prepareSchedule(store, planId, { sha, pairs }, read) {
  const plan = store.read(planId);
  const { baseSha, targetSha, files } = plan.analysis;
  const selected = store.execution(planId, targetSha);
  if (!baseSha || sha !== baseSha || sha === targetSha) throw Error('Expected distinct baseline SHA');
  if (!Array.isArray(pairs) || pairs.length !== selected.length ||
      new Set(pairs.map(p => p.caseId)).size !== pairs.length ||
      new Set(pairs.map(p => p.test)).size !== pairs.length) throw Error('Expected one baseline pair per selected case');

  // Project old-side edit ranges into the coordinate system of the baseline XML.
  const baseline = { module: plan.analysis.module, files: files.map(f => ({ newPath: f.oldPath, edits: f.edits.map(e => ({
    newStart: e.oldStart, newEndExclusive: e.oldEndExclusive
  })) })) };
  const before = testIndex(plan.analysis.baseTests);
  const after = testIndex(plan.analysis.targetTests);
  const evidence = [];
  const features = selected.map(({ caseId, revision, junit: required }) => {
    const pair = pairs.find(p => p.caseId === caseId);
    if (!pair || pair.revision !== revision) throw Error('Missing or stale baseline case: ' + caseId);
    if (required && pair.test !== required) throw Error('基线方法与用例目录不符 ' + caseId);
    const junit = read(pair.junit);
    const jacoco = read(pair.jacoco);
    const records = parseReport(new TextDecoder('utf-8', { fatal: true }).decode(junit));
    if (records.length !== 1 || records[0].test !== pair.test || !['PASS', 'FAIL'].includes(records[0].status)) {
      throw Error('Expected one baseline verdict matching ' + pair.test);
    }
    evidence.push({ caseId, revision, test: pair.test, status: records[0].status,
      ...(plan.analysis.targetTests ? { ...dependencyEvidence(before.get(pair.test), after.get(pair.test)),
        sourceCheck: sourceCheck(before.get(pair.test), after.get(pair.test)) } : {}),
      junitHash: hash(junit), coverageHash: hash(jacoco) });
    return { caseId, selected: true, coverage: changedCoverage(baseline, jacoco) };
  });
  const ranking = coverageOrders(features);
  if (!ranking?.orders) throw Error(ranking?.unavailable ?? 'No baseline coverage');
  const token = hash(JSON.stringify({ planId, evidence, ranking }));
  return { plan, selected, evidence, ranking, token };
}

export function saveSchedule(store, { plan, selected, evidence, ranking }, strategy) {
  if (!['TOTAL', 'ADDITIONAL'].includes(strategy)) throw Error('Unknown priority strategy');
  const { baseSha } = plan.analysis;
  const { steps } = ranking.orders.find(o => o.strategy === strategy);
  const ordered = steps.map(step => selected.find(item => item.caseId === step.caseId));
  let next = 0;
  const items = plan.items.map(item => item.selected ? ordered[next++] : item);
  const { planId: parentPlanId, ...snapshot } = plan;
  return store.save({ ...snapshot, items, schedule: {
    parentPlanId, baseSha, strategy, totalLines: ranking.totalLines, steps, evidence
  } });
}
