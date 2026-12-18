import { freezeId } from './freeze-junit-lifecycle.mjs';
import { readFileSync,writeFileSync,existsSync,mkdirSync } from 'node:fs';
import { root } from './runtime.mjs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { handleBusiness as act } from './business-junit-service.mjs';
import { analyzeVersions, draftPlan } from './analysis-service.mjs';
import { readTrace } from './plan-trace.mjs';

const [id,stage,...approved]=process.argv.slice(2);
assert.ok(['mysql','jsoup'].includes(id));
const study=join(root,'.local/lifecycle-study');
process.env.REGRESSION_PROJECTS=join(study,id==='mysql'?'projects.json':'extra.json');
process.env.VR_GENERATED_ARCHIVE=join(study,'archive');
const dir=join(study,id+'-follow');
mkdirSync(dir,{recursive:true});
const path=name=>join(dir,name+'.json');
const has=name=>existsSync(path(name));
const get=name=>JSON.parse(readFileSync(path(name)));
const save=(name,obj)=>writeFileSync(path(name),JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
if (id==='mysql'&&!has('protocol')) {
  const source=JSON.parse(readFileSync(join(root,'fixtures/junit-lifecycle/mysql/evidence.json')));
  for (const key of ['draft','supplement','analysis','trace']) save(key,source[key]);
  save('protocol',{...source.protocol,priorFreeze:source.protocol.freezeId,freezeId});
}
const protocol=get('protocol');
assert.equal(protocol.freezeId,freezeId);
const {input,fixed}=protocol;
if(stage==='generate' && !has('draft') && id==='jsoup') {
  const analysis=await analyzeVersions(input);
  const initial=draftPlan(analysis);
  assert.equal(initial.items.length,0);
  const {analysisId}=analysis;
  const info=await act('suggestions',{analysisId});
  const entry=info.methods.find(m=>m.method===input.spec.method&&m.type===input.spec.type&&m.fields[0]?.type==='String');
  save('analysis',{analysis,initial,entry});
  assert.ok(entry);
  const scope={...input,analysisId};
  const preview=await act('preview',scope);
  save('preview',preview);
  console.log(entry.signature,entry.direct,preview.branches.decisions.length,preview.branches.skipped.length);
  assert.ok(approved.includes('--allow-remote'));
  try {
    const draft=await act('draft',{...scope,previewId:preview.previewId,allowRemote:true});
    save('draft',draft);
    save('trace',readTrace(draft.traceId));
    console.log(draft.model,draft.attempts.length,draft.usage,draft.cases.map(c=>c.args));
    if (draft.branches.additions.length) save('supplement',await act('supplement',{planId:draft.planId}));
  } catch(e) {
    save('failure',{message:e.message,traceId:e.traceId});
    if (e.traceId) save('trace',readTrace(e.traceId));
    throw e;
  }
}
const names=has('supplement')?['draft','supplement']:['draft'];
for (const name of names) {
  const draft=get(name);
  if (['preflight','generate'].includes(stage)&&!has(name+'-compile')) {
    const report=await act('preflight',{planId:draft.planId});
    save(name+'-compile',report);
    console.log(id,name,report.compiled,report.imports,report.retry?.[0].attempts.at(-1).diagnostics?.slice(0,320));
    if(report.compiled){
      const plan=await act('review',{planId:report.repairedPlan??draft.planId});
      assert.deepEqual(plan.cases,draft.cases);
      save(name+'-review',plan);
      console.log('Review',plan.planId,plan.recoveredJars,plan.code===draft.code);
    }
  }
  if (!has(name+'-review')) continue;
  const {planId}=get(name+'-review');
  if(stage==='execute'&&approved.includes(planId)&&!has(name+'-run')) {
    const result=await act('execute',{planId,approvedPlan:planId,trustCode:true});
    save(name+'-run',result);
    console.log(id,name,result.runId,result.outcomes.map(o=>o.status),result.target.coverage);
  }
  if (name!==names.at(-1)||!has(name+'-run')) continue;
  const {runId}=get(name+'-run');
  if(stage==='enroll'&&approved.includes(runId)&&!has('next')) {
    const {catalogToken}=await act('promotion',{planId,runId});
    const enrollment=await act('publish',{planId,runId,catalogToken,approvedPlan:planId,confirmRegression:true});
    if (!has('enrollment')) save('enrollment',enrollment);
    const analysis=await analyzeVersions({projectId:id,base:input.target,target:fixed,module:input.spec.module??''});
    const draft=draftPlan(analysis);
    const rec=analysis.junitRecommendations.find(g=>g.caseId===enrollment.caseId);
    assert.ok(rec?.available && rec.planId===planId && rec.runId===runId);
    assert.ok(draft.items.some(i=>i.caseId===rec.caseId&&i.recommended));
    const next=await act('reuse',{planId:rec.planId,runId:rec.runId,target:fixed,confirmRules:true});
    assert.equal(next.code,get(name+'-review').code);
    assert.deepEqual(next.recoveredJars,get(name+'-review').recoveredJars);
    save('recommended',{analysis,draft,rec});
    save('next',next);
    console.log(id,rec.caseId,next.planId);
  }
  if(stage==='replay'&&has('next')&&approved.includes(get('next').planId)&&!has('continued')) {
    const next=get('next');
    const replay=has('replay')?get('replay'):await act('execute',{planId:next.planId,approvedPlan:next.planId,trustCode:true});
    if(!has('replay'))save('replay',replay);
    const data={planId:next.planId,runId:replay.runId};
    assert.ok(replay.outcomes.every(o=>['PASS','RECOVERED'].includes(o.status)));
    const {catalogToken}=await act('promotion',data);
    const saved=await act('publish',{...data,catalogToken,approvedPlan:next.planId});
    assert.ok(saved.continued&&saved.caseId===get('enrollment').caseId);
    save('continued',saved);
    console.log(id,replay.outcomes.map(o=>o.status),saved.version);
  }
}
