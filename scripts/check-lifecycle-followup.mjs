import { freezeId } from './verify-lifecycle-cache.mjs';
import { join } from 'node:path';
import { readFileSync,writeFileSync,readdirSync,mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { git, root } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';
import { recognizeBusiness } from './business-junit-design.mjs';
import { checkTrace } from './plan-trace.mjs';
import { expression } from './java-decisions.mjs';

const capture=process.argv.includes('--capture');
const original=capture||process.argv.includes('--original');
const study=join(root,'.local/lifecycle-study');
const folder=join(root,'fixtures/junit-cache');
const digest=obj=>fingerprint(JSON.stringify(obj));
const load=path=>JSON.parse(readFileSync(path));
function store(path,text) {
  if(capture) {
    mkdirSync(join(path,'..'),{recursive:true});
    writeFileSync(path,text,{flag:'wx'});
  }
  assert.equal(fingerprint(readFileSync(path,'utf8').replaceAll('\r\n','\n')),fingerprint(text));
}
function record({planId,...body}) {
  assert.equal(planId,digest(body));
}
function collect(id) {
  const dir=join(study,id+'-follow');
  const data=Object.fromEntries(readdirSync(dir).filter(f=>f.endsWith('.json')).sort().map(f=>[f.slice(0,-5),load(join(dir,f))]));
  const {input:{base,target},tree,fixed,sample,path}=data.protocol;
  const repo=join(study,id);
  const src=(sample.module?sample.module+'/':'')+'src/main/java';
  assert.equal(git(repo,'rev-parse',base+':'+src).trim(),git(repo,'rev-parse',sample.commit+':'+src).trim());
  assert.equal(git(repo,'rev-parse',base+'^{tree}').trim(),tree);
  assert.equal(git(repo,'rev-parse',fixed+'^{tree}').trim(),tree);
  assert.equal(git(repo,'diff','--name-only',base,target).trim(),path);
  assert.equal(git(repo,'cat-file','blob',base+':'+path).replace(sample.before,sample.after),git(repo,'cat-file','blob',target+':'+path));
  assert.ok(git(repo,'ls-tree','-r','--name-only',base).trim().split('\n').every(p=>p.startsWith(src+'/')||p.endsWith('pom.xml')));
  const archive=join(study,'archive');
  const get=(kind,key)=>({planId:key,...load(join(archive,'business-junit-'+kind,key+'.json'))});
  data.records=[data['draft-run'],data['supplement-run'],data.replay].filter(Boolean).map(run=>get('runs',run.runId));
  data.binding=get('bindings',data.enrollment.caseId.slice(3));
  data.continuation=readdirSync(join(archive,'business-junit-bindings')).filter(f=>f.endsWith('.json'))
    .map(f=>get('bindings',f.slice(0,-5))).find(b=>b.root===data.binding.planId&&b.runId===data.replay.runId);
  return data;
}
for(const id of ['mysql','jsoup']) {
  const path=join(folder,id,'evidence.json');
  const data=original?collect(id):load(path);
  store(path,JSON.stringify(data,null,2)+'\n');
  const {protocol,draft,trace,analysis,records,next,replay,recommended,enrollment,binding,continuation,continued}=data;
  assert.equal(protocol.freezeId,freezeId);
  if(id==='mysql') {
    const old=load(join(root,'fixtures/junit-lifecycle/mysql/evidence.json'));
    for(const key of ['trace','draft','supplement']) assert.deepEqual(data[key],old[key]);
    assert.equal(old['draft-compile'].compiled,false);
  } else assert.equal(digest(protocol),'8fdcbc218a451f14ee8db6792023535ebf9dbba21b0440ccb0752e7d7664b378');
  assert.deepEqual(analysis.initial.items,[]);
  assert.equal(analysis.analysis.analysisId,draft.analysisId);
  assert.equal(trace.provider,'DEEPSEEK');
  store(join(folder,'model-traces',draft.traceId+'.json'),JSON.stringify(trace,null,2)+'\n');
  checkTrace(draft,folder);
  assert.deepEqual(recognizeBusiness(draft.profile,trace.replies.at(-1),false).plan,draft.plan);
  const spec=protocol.input.spec;
  const oracle=expression(spec.expected,spec.fields.map(f=>f.name));
  assert.equal(draft.cases.length,spec.count);
  const names=data.supplement?['draft','supplement']:['draft'];
  for(const name of names) {
    const plan=data[name+'-review'];
    record(data[name]);
    const {compilationId,...report}=data[name+'-compile'];
    assert.equal(digest(report),compilationId);
    assert.equal(report.originalPlan,data[name].planId);
    assert.ok(report.initial.every(s=>!s.compiled)&&report.retry.every(s=>s.compiled));
    assert.equal(report.repairedPlan,plan.planId);
    assert.equal(plan.repairOf,data[name].planId);
    assert.deepEqual(plan.recoveredJars,report.recoveredJars);
    assert.deepEqual(plan.cases,data[name].cases);
    assert.equal(plan.code,data[name].code);
    checkTrace(plan,folder);
    store(join(folder,id,name,'GeneratedRegressionTest.java'),plan.code);
  }
  for(const name of [...names,'replay']) {
    const [plan,run]=name==='replay'?[next,replay]:[data[name+'-review'],data[name+'-run']];
    record(plan);
    const {runId,...result}=run;
    const proof=records.find(r=>r.planId===runId);
    record(proof);
    assert.equal(proof.approvedPlan,plan.planId);
    assert.deepEqual(proof.result,result);
    assert.equal(run.codeHash,fingerprint(plan.code));
    const sides=[run.base,run.target];
    assert.deepEqual(sides.map(s=>s.sha),plan.profile.versions.map(v=>v.sha));
    for(const side of sides) {
      assert.ok(side.stable&&side.coverage.some(m=>m.instructions>0));
      assert.equal(side.rounds.length,2);
      assert.deepEqual(side.rounds[0].rows,side.rounds[1].rows);
      assert.equal(side.rounds[0].testSetHash,side.rounds[1].testSetHash);
      for(const r of side.rounds) {
        assert.equal(r.started,plan.cases.length);
        assert.deepEqual(r.rows.map(t=>t.test).sort(),plan.cases.map(c=>'GeneratedRegressionTest#'+c.name+'()').sort());
      }
    }
    for(const [i,c] of plan.cases.entries()) {
      assert.equal(c.expected,oracle(c.args));
      const [a,b]=sides.map(s=>s.rounds[0].rows.find(r=>r.test==='GeneratedRegressionTest#'+c.name+'()').status);
      assert.ok([a,b].every(v=>['PASS','FAIL'].includes(v)) && (a==='PASS'||b==='PASS'));
      assert.equal(run.outcomes[i].name,c.name);
      assert.equal(run.outcomes[i].status,a===b?'PASS':a==='PASS'?'REGRESSION':'RECOVERED');
    }
    console.log(id,name,run.outcomes.map(o=>o.status).join(' '));
  }
  const enrolled=data[names.at(-1)+'-review'], run=data[names.at(-1)+'-run'];
  record(binding);
  record(continuation);
  assert.equal(enrollment.caseId,'JG-'+binding.planId);
  assert.equal(binding.originPlan,enrolled.planId);
  assert.equal(binding.runId,run.runId);
  assert.ok(recommended.draft.items.some(i=>i.caseId===enrollment.caseId&&i.recommended));
  assert.ok(recommended.rec.available&&recommended.rec.caseId===enrollment.caseId);
  assert.deepEqual(next.reuse,{planId:enrolled.planId,runId:run.runId});
  assert.deepEqual(next.profile.versions.map(v=>v.sha),[protocol.input.target,protocol.fixed]);
  assert.equal(next.code,enrolled.code);
  assert.deepEqual(next.recoveredJars,enrolled.recoveredJars);
  assert.deepEqual(run.target.rounds[0].rows,replay.base.rounds[0].rows);
  const changed=run.outcomes.filter(o=>o.status==='REGRESSION').map(o=>o.name);
  assert.ok(changed.length>0);
  assert.deepEqual(replay.outcomes.filter(o=>o.status==='RECOVERED').map(o=>o.name),changed);
  assert.equal(continuation.root,binding.planId);
  assert.equal(continuation.runId,replay.runId);
  assert.equal(continued.caseId,enrollment.caseId);
  assert.equal(continued.version,enrollment.version);
}
for(const id of ['transit','labels']) {
  const proof=load(join(folder,'development',id+'.json'));
  for(const group of Object.values(proof)) {
    for(const [key,value] of Object.entries(group)) assert.equal(digest(value),key);
  }
  const [report]=Object.values(proof.compilations);
  assert.ok(report.repaired&&report.initial.every(s=>!s.compiled)&&report.retry.every(s=>s.compiled));
  const before=proof.plans[report.originalPlan], after=proof.plans[report.repairedPlan];
  assert.deepEqual(before.cases,after.cases);
  if(id==='transit') {
    assert.equal(report.adapters[0].name,'of');
    assert.notEqual(before.code,after.code);
    assert.ok(report.initial.every(s=>s.build.modules.some(m=>m.module==='types')));
    assert.ok(after.cases.some(c=>c.source==='BRANCH'&&c.args[0]===7));
    assert.match(after.code,/org\.mockito\.Mockito\.when/);
  } else {
    assert.equal(before.code,after.code);
    assert.equal(report.recoveredJars.length,1);
  }
  const [runId,run]=Object.entries(proof.runs).find(([,r])=>r.approvedPlan===report.repairedPlan);
  const replay=Object.values(proof.runs).find(r=>proof.plans[r.approvedPlan].reuse?.runId===runId);
  assert.equal(replay.result.codeHash,after.codeHash);
  assert.ok(run.result.outcomes.some(o=>o.status==='REGRESSION'));
  assert.ok(replay.result.outcomes.some(o=>o.status==='RECOVERED'));
  assert.deepEqual(run.result.target.rounds[0].rows,replay.result.base.rounds[0].rows);
  console.log('Verified development repair',id);
}
