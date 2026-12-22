import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { freezeId } from './freeze-junit-lifecycle.mjs';
import { git, writeJson } from './runtime.mjs';
import { analyzeVersions } from './analysis-service.mjs';
import { handleBusiness as act } from './business-junit-service.mjs';
import { fingerprint } from './plan-format.mjs';
import { checkTrace } from './plan-trace.mjs';

const [, , directory, stage, approval]=process.argv;
const folder=resolve(directory),repo=join(folder,'repo');
const read=(name)=>JSON.parse(readFileSync(join(folder,name+'.json'),'utf8').replace(/^\uFEFF/,''));
const save=(name,value)=>writeFileSync(join(folder,name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const hash=x=>fingerprint(JSON.stringify(x));
const setup=read('setup');
const {projectId,base,target,spec,budget}=setup;
assert.match(target,/^[a-f0-9]{40}$/);
assert.match(base,/^[a-f0-9]{40}$/);
assert.equal(git(repo,'rev-parse',target+'^').trim(),base);
const module=spec.module??'';
const path=(module?module+'/':'')+'src/main/java/'+spec.type.replaceAll('.','/')+'.java';
const blobs=[base,target].map(sha=>git(repo,'rev-parse',sha+':'+path).trim());
assert.notEqual(blobs[0],blobs[1]);
process.env.REGRESSION_PROJECTS=join(folder,'projects.json');
process.env.VR_GENERATED_ARCHIVE=join(folder,'archive');
writeJson(process.env.REGRESSION_PROJECTS,[{id:projectId,repo,catalog:'fixtures/empty-catalog.json'}]);
if(stage==='preview'){
  // No suggestions, catalog import, build plugins, test sources or upstream reports.
  const {analysisId}=await analyzeVersions({projectId,base,target,module});
  const input={projectId,base,target,analysisId,spec,budget,author:true};
  const p=await act('preview',input);
  input.graphId=p.focus.graphId;
  assert.ok(p.payloadBytes<=budget&&p.modelPayload.context.excerpts.length);
  const lock={freezeId,setup,blobs,path,input,previewId:p.previewId,bytes:p.payloadBytes,payloadHash:hash(p.modelPayload)};
  save('payload',p.modelPayload);
  save('lock',lock);
  console.log('Review payload',hash(lock),p.payloadBytes);
}else{
  const lock=read('lock');
  assert.equal(lock.freezeId,freezeId);
  assert.deepEqual(lock.setup,setup);
  assert.equal(lock.payloadHash,hash(read('payload')));
  if(stage==='draft'||stage==='extend'){
    if(stage==='draft')assert.equal(approval,hash(lock));
    else assert.match(approval,/^[a-f0-9]{64}$/);
    const data={allowRemote:true,allowCode:true};
    const ref=stage==='extend'?read(approval+'/result'):null;
    save('requested-'+approval,{approval,stage,time:new Date().toISOString()});
    const draft=ref?await act('extend',{...data,planId:ref.approvedPlan,runId:ref.runId}):
      await act('draft',{...lock.input,...data,previewId:lock.previewId});
    assert.equal(checkTrace(draft).provider,'DEEPSEEK');
    const report=await act('preflight',{planId:draft.planId,allowFeedback:true});
    save('compilation-'+draft.planId,report);
    assert.ok(report.compiled,report.stop);
    const plan=await act('review',{planId:report.repairedPlan??draft.planId});
    assert.equal(checkTrace(plan).provider,'DEEPSEEK');
    mkdirSync(join(folder,plan.planId));
    save(plan.planId+'/plan',plan);
    writeFileSync(join(folder,plan.planId,'GeneratedRegressionTest.java'),plan.code,{flag:'wx'});
    console.log('Review Java',plan.planId,plan.usage,report.repaired,plan.code);
  }else if(stage==='execute'){
    assert.match(approval,/^[a-f0-9]{64}$/);
    const plan=read(approval+'/plan');
    assert.equal(plan.planId,approval);
    assert.equal(plan.codeHash,fingerprint(readFileSync(join(folder,approval,'GeneratedRegressionTest.java'))));
    const result=await act('execute',{planId:approval,approvedPlan:approval,trustCode:true});
    save(approval+'/result',{approvedPlan:approval,...result});
    console.log('Result',approval,result.outcomes.map(o=>o.status),result.progress);
  }else throw Error('preview | draft <lock digest> | execute <plan> | extend <prior plan>');
}
