import { freezeId } from './freeze-junit-lifecycle.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { git, root } from './runtime.mjs';
import { handleBusiness as act } from './business-junit-service.mjs';
import { analyzeVersions, draftPlan } from './analysis-service.mjs';

const study = join(root,'.local/lifecycle-study');
process.env.REGRESSION_PROJECTS = join(study,'projects.json');
process.env.VR_GENERATED_ARCHIVE = join(study,'archive');
const [stage,...args]=process.argv.slice(2);
for (const id of ['greet','mysql','codec']) {
  const dir=join(study,id+'-proof');
  const file=name=>join(dir,name+'.json');
  const get=name=>JSON.parse(readFileSync(file(name)));
  const has=name=>existsSync(file(name));
  const save=(name,obj)=>writeFileSync(file(name),JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
  const {input,sample,fixed,tree,mutated,path,freezeId:locked}=get('protocol');
  const repo=join(study,id);
  assert.equal(freezeId,locked);
  assert.equal(git(repo,'rev-parse',input.base+'^{tree}').trim(),tree);
  assert.equal(git(repo,'rev-parse',input.target+':'+path).trim(),mutated);
  assert.equal(git(repo,'diff','--name-only',input.base,fixed).trim(),'');
  if (!has('draft')) continue;
  const names=has('supplement') ? ['draft','supplement'] : ['draft'];
  for (const name of names) {
    const p=get(name);
    if (stage==='preflight' && !has(name+'-compile')) {
      const diagnostic=await act('preflight',{planId:p.planId});
      save(name+'-compile',diagnostic);
      console.log(id,name,diagnostic.compiled,diagnostic.repaired,diagnostic.initial[0].attempts.at(-1).diagnostics?.slice(0,300));
    }
    if (!has(name+'-compile')) continue;
    const diagnostic=get(name+'-compile');
    if (!diagnostic.compiled) continue;
    const planId=diagnostic.repairedPlan??p.planId;
    if (stage==='execute' && args.includes(planId) && !has(name+'-run')) {
      const run=await act('execute',{planId,approvedPlan:planId,trustCode:true});
      save(name+'-run',run);
      console.log(id,name,run.outcomes.map(o=>o.status),run.target.coverage);
    }
    if (name!==names.at(-1) || !has(name+'-run')) continue;
    const run=get(name+'-run');
    const {runId}=run;
    if (stage==='enroll' && args.includes(runId) && !has('enrollment')) {
      const {catalogToken}=await act('promotion',{planId,runId});
      const saved=await act('publish',{catalogToken,planId,runId,approvedPlan:planId,confirmRegression:true});
      save('enrollment',saved);
    }
    if (stage==='enroll' && has('enrollment') && !has('next')) {
      const analysis=await analyzeVersions({projectId:id,base:input.target,target:fixed,module:sample.module});
      const draft=draftPlan(analysis);
      const rec=analysis.junitRecommendations.find(g=>g.caseId===get('enrollment').caseId);
      assert.ok(rec?.available && rec.planId===planId && rec.runId===runId);
      assert.ok(draft.items.find(i=>i.caseId===rec.caseId)?.recommended);
      const next=await act('reuse',{planId:rec.planId,runId:rec.runId,target:fixed,confirmRules:true});
      assert.equal(next.codeHash,run.codeHash);
      save('recommended',{analysis,draft,rec});
      save('next',next);
      console.log(id,rec.caseId,next.planId);
    }
    if (stage==='replay' && has('next') && args.includes(get('next').planId) && !has('continued')) {
      const next=get('next');
      const replay=has('replay')?get('replay'):await act('execute',{planId:next.planId,approvedPlan:next.planId,trustCode:true});
      if (!has('replay')) save('replay',replay);
      const data={planId:next.planId,runId:replay.runId};
      assert.ok(replay.outcomes.every(o=>['PASS','RECOVERED'].includes(o.status)));
      const {catalogToken}=await act('promotion',data);
      const saved=await act('publish',{...data,catalogToken,approvedPlan:next.planId});
      assert.ok(saved.continued && saved.caseId===get('enrollment').caseId);
      save('continued',saved);
      console.log(id,replay.outcomes.map(o=>o.status),saved.version);
    }
  }
}
