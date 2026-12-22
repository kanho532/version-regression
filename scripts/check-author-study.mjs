import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { freezeId } from './freeze-junit-lifecycle.mjs';
import { checkTrace, readTrace } from './plan-trace.mjs';
import { root, git } from './runtime.mjs';
import { progress } from './junit-feedback.mjs';
import { changeVerdict } from './change-coverage.mjs';
import { fingerprint } from './plan-format.mjs';
import { recognizeSource, freezeSource } from './junit-author.mjs';
import { libraryHash } from './junit-libraries.mjs';

const hash=x=>fingerprint(JSON.stringify(x));
const folder=name=>join(root,'fixtures','junit-author',name);
const read=(dir,path)=>readFileSync(join(dir,path),'utf8').replaceAll('\r\n','\n');
const json=(dir,path)=>JSON.parse(read(dir,path+'.json'));
function verifyModel(dir,plan,parent=[]){
  assert.equal(checkTrace(plan,dir).provider,'DEEPSEEK');
  const trace=readTrace(plan.traceId,dir);
  const proposal=recognizeSource(plan.profile,trace.replies.at(-1),parent);
  assert.deepEqual(proposal.plan,plan.plan);
  const blank={names:[],decisions:[]};
  const built=freezeSource(plan,[blank,blank]);
  assert.deepEqual(built.cases,plan.cases);
  assert.equal(built.code,plan.code);
  assert.equal(built.codeHash,plan.codeHash);
  assert.equal(plan.libraryHash,libraryHash);
}
for(const name of ['semver4j','commons-net','workbench']){
  const dir=folder(name);
  const lock=name==='workbench'?null:json(dir,'lock');
  if(lock){
    assert.equal(lock.freezeId,freezeId);
    assert.equal(lock.setup.projectId,name);
    assert.ok(lock.bytes<=lock.setup.budget);
    if(process.argv.includes('--original')){
      const path=join(root,'.local/author-study',name),repo=join(path,'repo');
      const {base,target}=lock.setup;
      assert.equal(git(repo,'rev-parse',target+'^').trim(),base);
      assert.deepEqual([base,target].map(sha=>git(repo,'rev-parse',sha+':'+lock.path).trim()),lock.blobs);
      assert.equal(hash(json(path,'payload')),lock.payloadHash);
      assert.deepEqual(json(path,'lock'),lock);
    }
  }
  let prior;
  for(let i=0;i<=3;i++){
    const {plan,report,run}=json(dir,'round-'+i);
    const {result:r}=run;
    const planId=hash(plan);
    assert.equal(planId,run.approvedPlan);
    assert.equal(report.originalPlan,planId);
    assert.ok(report.initial.every(s=>s.compiled)&&!report.repaired);
    assert.equal(r.codeHash,plan.codeHash);
    if(lock){
      assert.equal(plan.previewId,lock.previewId);
      assert.deepEqual(plan.profile.versions.map(v=>v.sha),[lock.setup.base,lock.setup.target]);
      if(i===0)assert.equal(plan.contextHash,lock.payloadHash);
    }
    if(prior){
      assert.equal(plan.iteration.planId,hash(prior.plan));
      assert.equal(plan.iteration.runId,hash(prior.run));
      assert.deepEqual(plan.iteration.before,prior.run.result.progress.totals);
    }
    verifyModel(dir,plan,prior?.plan.plan.methods);
    for(const [n,side] of [r.base,r.target].entries()){
      assert.equal(side.sha,plan.profile.versions[n].sha);
      assert.ok(side.stable&&side.attempts.at(-1).ok);
      assert.deepEqual(side.rounds[0].rows,side.rounds[1].rows);
      assert.equal(side.rounds[0].started,plan.cases.length);
      for(const c of plan.cases){
        const t=side.rounds[0].rows.find(x=>x.test==='GeneratedRegressionTest#'+c.name+'()');
        const o=r.outcomes.find(x=>x.name===c.name);
        assert.equal(t.status,n?o.after:o.before);
        assert.equal(o.status,o.before==='PASS'?(o.after==='PASS'?'PASS':'REGRESSION'):'RECOVERED');
        assert.ok(['PASS','FAIL'].includes(t.status));
      }
    }
    assert.deepEqual(changeVerdict(plan,r),r.changeVerdict);
    assert.ok(r.changeVerdict.verified);
    assert.deepEqual(JSON.parse(JSON.stringify(progress(plan,r))),r.progress);
    assert.equal(i,r.progress.round);
    if(lock)assert.ok(r.outcomes.every(o=>o.after==='PASS')&&r.outcomes.some(o=>o.before==='FAIL'));
    console.log(name,i,r.progress.totals,r.outcomes.map(o=>o.status));
    if(r.progress.stop){
      assert.equal(read(dir,'GeneratedRegressionTest.java'),plan.code);
      break;
    }
    assert.ok(i<3);
    prior={plan,run};
  }
}
const repair=folder('repair'),report=json(repair,'compilation'),fixed=json(repair,'repaired');
assert.ok(report.initial.every(s=>!s.compiled)&&report.retry.every(s=>s.compiled));
assert.equal(report.repairedPlan,hash(fixed));
assert.equal(report.originalPlan,fixed.repairOf);
assert.equal(report.feedback.at(-1).traceId,fixed.traceId);
verifyModel(repair,fixed);
console.log('Verified diagnostic repair on both versions');
