import assert from 'node:assert/strict';
import { resolve, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { agentAction } from './agent-service.mjs';

// Run against the disposable repository printed by check-native-agent.mjs.
const dir=resolve(process.argv[2]);
process.env.REGRESSION_PROJECTS=join(dir,'projects.json');
process.env.VR_GENERATED_ARCHIVE=join(dir,'archive');
const {analysisId,plan}=JSON.parse(readFileSync(join(dir,'input.json')));
const {scopeId}=await agentAction('preview',{analysisId});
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
  console.log('Native Maven compile diagnosis, revised file, fresh approval and stable comparison passed.');
}finally{model.close();}
