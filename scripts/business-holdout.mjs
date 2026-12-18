import './freeze-business-junit.mjs';
import { root } from './runtime.mjs';
import { join } from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { handleBusiness } from './business-junit-service.mjs';
import { readTrace } from './plan-trace.mjs';
import { fingerprint } from './plan-format.mjs';
import assert from 'node:assert/strict';

const study = join(root, '.local/business-junit-v2');
process.env.REGRESSION_PROJECTS = join(study, 'registry.json');
process.env.VR_GENERATED_ARCHIVE = join(study, 'archive');
const [phase, ...ids] = process.argv.slice(2);
for (const id of ids) {
  assert.ok(['spring','math','validator','config','collections'].includes(id));
  process.env.REGRESSION_PROJECTS = join(study, ['config','collections'].includes(id) ? 'supplemental-registry.json' : 'registry.json');
  const file = name => join(study, id + '-evidence', name + '.json');
  const get = name => JSON.parse(readFileSync(file(name)));
  const save = (name, data) => { writeFileSync(file(name), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' }); return data; };
  const input = get('input'), protocol = get('protocol');
  assert.equal(fingerprint(readFileSync(file('input'))), protocol.inputHash);
  console.log(id, fingerprint(readFileSync(file('protocol'))));
  try {
    if (phase === 'preview') {
      const p = save('preview', await handleBusiness('preview', input));
      console.log(JSON.stringify(p.modelPayload), 'evaluated', p.branches.decisions.length, 'skipped', p.branches.skipped.length);
    } else if (phase === 'draft') {
      assert.ok(!existsSync(file('draft')));
      let attempt = 0;
      while (existsSync(file('failure-' + attempt))) {
        const trace = readTrace(get('failure-' + attempt++).traceId);
        assert.ok(trace.outcome === 'PROVIDER_ERROR' && trace.replies.every(r => !r));
      }
      const { previewId } = get('preview');
      let draft;
      try {
        draft = save('draft', await handleBusiness('draft', { ...input, previewId, allowRemote: true }));
      } catch (e) {
        if (e.traceId) save('failure-' + attempt, { traceId: e.traceId });
        throw e;
      }
      const plan = draft.branches.additions.length
        ? save('full', await handleBusiness('supplement', { planId: draft.planId })) : draft;
      console.log(plan.usage, 'rounds', plan.attempts.length, 'added', plan.branches.additions.length, plan.code);
    } else if (phase === 'execute' || phase === 'offline') {
      const offline = phase === 'offline';
      if (offline && !JSON.parse(readFileSync(join(root, 'fixtures/business-junit', id, 'evidence.json'))).proposal)
        throw Error('原始模型回复被拒绝，禁止作为合格计划重放');
      const draft = offline ? save('offline-draft', await handleBusiness('draft', {
        ...input, previewId: get('preview').previewId,
        candidate: JSON.stringify(JSON.parse(readFileSync(join(root, 'fixtures/business-junit', id, 'evidence.json'))).proposal)
      })) : get('draft');
      const plan = !draft.branches.additions.length ? draft : offline
        ? save('offline-full', await handleBusiness('supplement', { planId: draft.planId })) : get('full');
      const prefix = offline ? 'offline-' : '';
      const execute = async (key, p) => {
        const { planId } = p;
        const result = save(prefix + key, await handleBusiness('execute', { planId, approvedPlan: planId, trustCode: true }));
        console.log(key, result.outcomes.filter(o => o.status !== 'PASS'), 'coverage', result.base.coverage, result.target.coverage);
        return result;
      };
      const { code } = await handleBusiness('export', { planId: plan.planId, approvedPlan: plan.planId });
      assert.equal(code, plan.code);
      writeFileSync(join(study, id + '-evidence', prefix + 'GeneratedRegressionTest.java'), code, { flag: 'wx' });
      if (plan !== draft) await execute('raw', draft);
      const first = await execute('run', plan);
      const next = save(prefix + 'reuse', await handleBusiness('reuse', {
        planId: plan.planId, runId: first.runId, target: protocol.fixed, confirmRules: true }));
      assert.equal(next.code, code);
      await execute('replay', next);
    } else throw Error('choose preview, draft, execute or offline');
  } catch (error) {
    if (phase === 'execute' && !existsSync(file('error')))
      save('error', { message: (error.stderr || error.message).toString().slice(0, 1200) });
    console.error(id, (error.stderr || error.message).toString().slice(0, 1200));
    process.exitCode = 1;
  }
}
