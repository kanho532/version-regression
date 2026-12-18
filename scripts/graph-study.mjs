import { freezeId } from './freeze-junit-lifecycle.mjs';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fingerprint } from './plan-format.mjs';
import { git, writeJson } from './runtime.mjs';
import { analyzeVersions } from './analysis-service.mjs';
import { handleBusiness as act } from './business-junit-service.mjs';
import { checkTrace } from './plan-trace.mjs';
import { businessGuidance } from './business-junit-design.mjs';

// The isolated directory contains a production-only repo and an independent
// study specification. Preview, remote drafting and execution are separate.
const [dir,stage,approval]=process.argv.slice(2);
const folder=resolve(dir),repo=join(folder,'repo');
const read=name=>JSON.parse(readFileSync(join(folder,name+'.json'),'utf8'));
const save=(name,value)=>writeFileSync(join(folder,name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const hash=value=>fingerprint(JSON.stringify(value));
process.env.REGRESSION_PROJECTS=join(folder,'projects.json');
process.env.VR_GENERATED_ARCHIVE=join(folder,'archive');
const setup=read('setup');
const {projectId,base,target,spec,budget}=setup;
for(const sha of [base,target]){
  assert.match(sha,/^[a-f0-9]{40}$/);
  const paths=git(repo,'ls-tree','--name-only','-r',sha).trim().split('\n');
  assert.ok(paths.every(p=>p.startsWith('src/main/java/')||p==='pom.xml'));
}
writeJson(process.env.REGRESSION_PROJECTS,[{id:projectId,repo,catalog:'fixtures/empty-catalog.json'}]);
if(stage==='preview') {
  const {analysisId}=await analyzeVersions({projectId,base,target});
  const info=await act('suggestions',{analysisId});
  assert.deepEqual(info.existing,[]);
  assert.deepEqual(info.sourceTests,[]);
  const input={projectId,base,target,analysisId,graphId:info.graphId,budget,spec};
  const p=await act('preview',input);
  assert.ok(p.payloadBytes<=budget&&p.modelPayload.context.excerpts.length);
  const lock={freezeId,setup,input,previewId:p.previewId,focus:p.focus,bytes:p.payloadBytes,payloadHash:hash(p.modelPayload)};
  save('payload',p.modelPayload);
  save('lock',lock);
  console.log('Preview',hash(lock),p.payloadBytes,'bytes',info.affected.length,'affected types');
} else {
  const lock=read('lock');
  assert.equal(lock.freezeId,freezeId);
  assert.deepEqual(lock.setup,setup);
  assert.equal(hash(read('payload')),lock.payloadHash);
  if(stage==='--allow-remote'){
    assert.equal(approval,hash(lock),'review the exact payload and supply its lock digest');
    save('requested',{digest:approval,time:new Date().toISOString()});
    const draft=await act('draft',{...lock.input,previewId:lock.previewId,allowRemote:true,allowCode:true});
    assert.equal(draft.contextHash,lock.payloadHash);
    const trace=checkTrace(draft);
    assert.equal(trace.provider,'DEEPSEEK');
    assert.equal(draft.attempts[0].requestHash,draft.promptHash);
    const payload=read('payload');
    assert.equal(hash([{role:'system',content:businessGuidance(payload)},
      {role:'user',content:JSON.stringify(payload)}]),draft.promptHash);
    save('draft',{planId:draft.planId,usage:draft.usage,model:draft.model,trace,promptHash:draft.promptHash});
    const report=await act('preflight',{planId:draft.planId});
    save('compilation',report);
    if(!report.compiled)throw Error('Preflight failed. See compilation.json');
    const plan=await act('review',{planId:report.repairedPlan??draft.planId});
    save('approved-source',{planId:plan.planId,codeHash:plan.codeHash,cases:plan.cases,extra:plan.recoveredJars});
    writeFileSync(join(folder,'GeneratedRegressionTest.java'),plan.code,{flag:'wx'});
    console.log('Inspect generated Java before execution',plan.planId,draft.usage);
  } else if(stage==='--execute') {
    const plan=read('approved-source');
    assert.equal(approval,plan.planId);
    assert.equal(plan.codeHash,fingerprint(readFileSync(join(folder,'GeneratedRegressionTest.java'))));
    const result=await act('execute',{planId:plan.planId,approvedPlan:approval,trustCode:true});
    const {base,target,changeVerdict,outcomes,runId}=result;
    const side=s=>({sha:s.sha,stable:s.stable,coverageHash:s.coverageHash,coverage:s.coverage,
      changes:s.changes,tests:s.rounds.map(r=>r.testSetHash)});
    save('evidence',{freezeId,setup,lock:hash(lock),draft:read('draft'),runId,bytes:lock.bytes,payloadHash:lock.payloadHash,
      repaired:read('compilation').repaired,plan,base:side(base),target:side(target),changeVerdict,outcomes});
    console.log(projectId,changeVerdict,outcomes.map(o=>o.status));
  } else throw Error('Choose preview, --allow-remote or --execute');
}
