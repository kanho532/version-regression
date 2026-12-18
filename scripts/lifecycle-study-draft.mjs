import { freezeId } from './freeze-junit-lifecycle.mjs';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';
import { analyzeVersions, draftPlan } from './analysis-service.mjs';
import { handleBusiness as act } from './business-junit-service.mjs';
import { readTrace } from './plan-trace.mjs';
import assert from 'node:assert/strict';

const study = join(root,'.local/lifecycle-study');
process.env.REGRESSION_PROJECTS = join(study,'projects.json');
process.env.VR_GENERATED_ARCHIVE = join(study,'archive');
const hashes={greet:'3473fa4eeb7f9c67a243130b186aaa885fbe05d02b6b5a1b7c0bb0aae017e9a1',
  mysql:'9f6d211c3293e94f9eaa014c1ac1b5ec684b1a7145d8d14afe245ee1b2539ec4',
  codec:'678f6ce0678e6c26a06e463177071bea9c97dcd9d2a9275b51bfdd8ee6c8a5dc'};
for (const [id,hash] of Object.entries(hashes)) {
  const dir=join(study,id+'-proof');
  const read = file => JSON.parse(readFileSync(join(dir,file+'.json')));
  const save = (file,obj) => writeFileSync(join(dir,file+'.json'),JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
  const protocol=read('protocol');
  assert.equal(fingerprint(JSON.stringify(protocol)),hash);
  assert.equal(protocol.freezeId,freezeId);
  const {input,sample}=protocol;
  if (existsSync(join(dir,'draft.json'))) continue;
  if (existsSync(join(dir,'failure.json'))) {
    const fail=read('failure');
    if (!fail.traceId || readTrace(fail.traceId).outcome!=='PROVIDER_ERROR' || !process.argv.includes('--retry-transport')) continue;
  }
  try {
    const analysis=await analyzeVersions({...input,module:sample.module});
    const {analysisId}=analysis;
    const initial=draftPlan(analysis);
    assert.equal(initial.items.length,0);
    const suggestions=await act('suggestions',{analysisId});
    const entry=suggestions.methods.find(m=>m.type===input.spec.type && m.method===input.spec.method &&
      m.fields.map(f=>f.type).join()===input.spec.fields.map(f=>f.type).join());
    assert.ok(entry,'公开签名缺失');
    if (!existsSync(join(dir,'analysis.json'))) save('analysis',{analysis,initial,entry});
    const scope={...input,analysisId};
    const preview=await act('preview',scope);
    console.log(id,entry.signature,entry.mode,entry.direct,preview.branches.decisions.length);
    if (!existsSync(join(dir,'preview.json'))) save('preview',preview);
    if (!process.argv.includes('--allow-remote')) continue;
    const draft=await act('draft',{...scope,previewId:preview.previewId,allowRemote:true});
    save('draft',draft);
    console.log(id,draft.model,draft.attempts.length,draft.usage,draft.cases.map(c=>c.args),draft.branches.additions.length);
    if (draft.branches.additions.length) save('supplement',await act('supplement',{planId:draft.planId}));
  } catch(e) {
    console.error(id,e.message.slice(-500));
    save(process.argv.includes('--retry-transport')?'transport-retry':'failure',{message:e.message,traceId:e.traceId});
    process.exitCode=1;
  }
}
