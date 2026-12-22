import assert from 'node:assert/strict';
import { resolve, join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { git } from './runtime.mjs';
import { analyzeVersions, projectCatalog } from './analysis-service.mjs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { agentAction } from './agent-service.mjs';

// Run against the disposable repository printed by check-native-agent.mjs.
const dir=resolve(process.argv[2]);
process.env.REGRESSION_PROJECTS=join(dir,'projects.json');
process.env.VR_GENERATED_ARCHIVE=join(dir,'archive');
const {analysisId,plan,base,target}=JSON.parse(readFileSync(join(dir,'input.json')));
const {scopeId,catalogToken}=await agentAction('preview',{analysisId});
const model=createServer(async(req,res)=>{
  let text='';
  for await(const chunk of req)text+=chunk;
  const body=JSON.parse(JSON.parse(text).messages[1].content);
  const reply=!body.observations.length?{queries:[{tool:'graph',type:'Shipping'},{tool:'source',type:'Rates'}]}:
    {reason:'Verify threshold',code:body.feedback?.task==='REPAIR'&&body.feedback.errors.length?
      plan.code:plan.code.replace('.charge(','.nonexistent(')};
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(reply)}}]}));
});
model.listen(0,'127.0.0.1');
await once(model,'listening');
const options={env:{VR_PLAN_MODEL:'offline',VR_PLAN_URL:'http://127.0.0.1:'+model.address().port+'/'}};
const remote={allowRemote:true,allowSource:true};
try{
  const first=await agentAction('draft',{...remote,issue:'Verify the threshold',analysisId,scopeId},options);
  const approval={planId:first.planId,approvedCode:first.codeHash,trustBuild:true};
  await assert.rejects(agentAction('execute',{...approval,trustBuild:false}));
  const failed=await agentAction('execute',approval);
  assert.equal(failed.next,'REPAIR',JSON.stringify(failed.result));
  const corrected=await agentAction('improve',{...remote,planId:first.planId,runId:failed.runId},options);
  assert.equal(corrected.codeHash,plan.codeHash);
  await assert.rejects(agentAction('execute',{...approval,planId:corrected.planId}),/审核/);
  await assert.rejects(agentAction('improve',{...remote,planId:corrected.planId,runId:failed.runId},options),/不一致/);
  const rerun=await agentAction('execute',{planId:corrected.planId,approvedCode:corrected.codeHash,trustBuild:true});
  assert.equal(rerun.result.outcomes[0].status,'REGRESSION');
  const listed=await agentAction('list',{analysisId});
  assert.ok(listed.plans.some(p=>p.planId===corrected.planId&&p.runs.some(r=>r.runId===rerun.runId)));
  assert.deepEqual(listed.warnings,[]);
  const publish={planId:corrected.planId,runId:rerun.runId,approvedCode:corrected.codeHash,catalogToken,confirmRegression:true};
  await assert.rejects(agentAction('publish',{...publish,runId:failed.runId}),/不一致/);
  await assert.rejects(agentAction('publish',{...publish,confirmRegression:false}),/回归/);
  await assert.rejects(agentAction('publish',{...publish,catalogToken:'0'.repeat(64)}),/目录/);
  const saved=await agentAction('publish',publish);
  assert.ok((await agentAction('publish',publish)).duplicate);
  assert.deepEqual((await projectCatalog('parcel')).catalog.cases[0].types,['pricing.Rates']);
  const reuse={analysisId,scopeId,caseId:saved.caseId,confirmRules:true};
  await assert.rejects(agentAction('reuse',reuse),/目录已变化/);
  const same=await analyzeVersions({projectId:'parcel',base,target});
  const wrongBase=await agentAction('preview',{analysisId:same.analysisId});
  await assert.rejects(agentAction('reuse',{...reuse,analysisId:same.analysisId,scopeId:wrongBase.scopeId}),/基线/);
  const rates=join(dir,'src/main/java/pricing/Rates.java');
  writeFileSync(rates,readFileSync(rates,'utf8').replace('n > 3','n >= 3'));
  git(dir,'add','src');
  git(dir,'-c','user.name=Local','-c','user.email=local@example.invalid','-c','commit.gpgsign=false','commit','-qm','restore threshold');
  const fixed=git(dir,'rev-parse','HEAD').trim();
  const analysis=await analyzeVersions({projectId:'parcel',base:target,target:fixed});
  assert.equal(analysis.junitRecommendations[0].caseId,saved.caseId);
  const view=await agentAction('preview',{analysisId:analysis.analysisId});
  assert.ok(view.recommended[0].available);
  const fresh={...reuse,analysisId:view.analysisId,scopeId:view.scopeId};
  await assert.rejects(agentAction('reuse',{...fresh,confirmRules:false}));
  const next=await agentAction('reuse',fresh);
  assert.equal(next.codeHash,corrected.codeHash);
  assert.equal(next.steps.length,0);
  const approval2={planId:next.planId,approvedCode:next.codeHash,trustBuild:true};
  await assert.rejects(agentAction('execute',{...approval2,trustBuild:false}));
  const fixedRun=await agentAction('execute',approval2);
  assert.equal(fixedRun.result.outcomes[0].status,'RECOVERED');
  const continuation=await agentAction('publish',{...publish,planId:next.planId,runId:fixedRun.runId,
    confirmRegression:false,catalogToken:view.catalogToken});
  assert.ok(continuation.continued);
  assert.equal(continuation.caseId,saved.caseId);
  assert.equal((await projectCatalog('parcel')).catalog.cases.length,1);
  const follow=await analyzeVersions({projectId:'parcel',base:fixed,target});
  assert.equal(follow.junitRecommendations[0].planId,next.planId);
  console.log('Verified Agent enrollment, regression confirmation, unchanged test reuse and recovery.');
  console.log('Native Maven compile diagnosis, revised file, fresh approval and stable comparison passed.');
}finally{model.close();}
