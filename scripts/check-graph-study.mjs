import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {freezeId} from './freeze-junit-lifecycle.mjs';
import {root,git} from './runtime.mjs';
import {fingerprint} from './plan-format.mjs';
import {checkTrace,readTrace} from './plan-trace.mjs';
import {recognizeBusiness,businessGuidance,freezeBusiness} from './business-junit-design.mjs';
import {changeVerdict} from './change-coverage.mjs';

const hash=value=>fingerprint(JSON.stringify(value));
const original=process.argv.includes('--original');
for(const id of ['jsemver','jackson-core']) {
  const dir=join(root,'fixtures/junit-graph',id);
  const read=file=>readFileSync(join(dir,file),'utf8').replaceAll('\r\n','\n');
  const json=name=>JSON.parse(read(name+'.json'));
  const e=json('evidence'),lock=json('lock'),run=json('run'),plan=json('plan');
  const {result}=run;
  assert.equal(e.freezeId,freezeId);
  assert.equal(lock.freezeId,freezeId);
  assert.equal(hash(lock),e.lock);
  assert.deepEqual(lock.setup,e.setup);
  assert.equal(lock.input.projectId,id);
  assert.equal(lock.previewId,plan.previewId);
  assert.equal(lock.payloadHash,plan.contextHash);
  assert.equal(e.payloadHash,plan.contextHash);
  assert.ok(lock.bytes===e.bytes&&e.bytes<=plan.budget);
  assert.deepEqual(lock.focus,plan.focus);
  assert.equal(hash(plan),e.plan.planId);
  assert.equal(run.approvedPlan,e.plan.planId);
  assert.equal(hash(run),e.runId);
  assert.equal(hash(result.outcomes),hash(e.outcomes));
  assert.equal(plan.codeHash,result.codeHash);
  assert.equal(plan.codeHash,fingerprint(read('GeneratedRegressionTest.java')));
  assert.deepEqual(e.plan.cases,plan.cases);
  assert.deepEqual(e.draft.trace,checkTrace(plan,dir));
  const trace=readTrace(plan.traceId,dir);
  assert.equal(trace.provider,'DEEPSEEK');
  assert.equal(trace.attempts.length,1);
  assert.equal(trace.attempts[0].requestHash,plan.promptHash);
  assert.deepEqual(trace.usage,e.draft.usage);
  const {plan:recognized}=recognizeBusiness(plan.profile,trace.replies[0],false);
  assert.deepEqual(recognized,plan.plan);
  const blank={names:[],decisions:[]};
  const rebuilt=freezeBusiness({...plan,plan:recognized},[blank,blank]);
  assert.deepEqual(rebuilt.cases,plan.cases);
  assert.equal(rebuilt.code,plan.code);
  assert.ok(json('compilation').initial.every(side=>side.compiled));
  assert.deepEqual(changeVerdict(plan,result),e.changeVerdict);
  assert.equal(result.outcomes.length,plan.cases.length);
  for(const [i,key] of ['base','target'].entries()) {
    const side=result[key];
    assert.equal(side.sha,e.setup[key]);
    assert.equal(side.sha,plan.profile.versions[i].sha);
    assert.ok(side.stable&&side.rounds.length===2);
    assert.deepEqual(side.rounds[0].rows,side.rounds[1].rows);
    assert.equal(side.rounds[0].testSetHash,side.rounds[1].testSetHash);
    assert.equal(side.rounds[0].started,plan.cases.length);
    assert.deepEqual(e[key].changes,side.changes);
    assert.equal(e[key].coverageHash,side.coverageHash);
    const goals=plan.focus.versions[i].goals;
    assert.ok(goals.length&&goals.length===side.changes.rows.length);
    for(const [j,row] of side.changes.rows.entries()) {
      const goal=goals[j];
      assert.equal(row.type,goal.type);
      assert.equal(row.signature,goal.signature);
      assert.equal(row.path,goal.path);
      assert.equal(row.hit,row.lines.filter(l=>l.covered>0).length);
      assert.equal(row.total,row.lines.length);
      for(const l of row.lines)assert.ok(goal.ranges.some(([a,b])=>l.line>=a&&l.line<b));
    }
    assert.equal(side.changes.hit,side.changes.rows.reduce((n,r)=>n+r.hit,0));
  }
  for(const c of plan.cases){
    const [before,after]=[result.base,result.target].map(s=>s.rounds[0].rows.find(r=>
      r.test==='GeneratedRegressionTest#'+c.name+'()').status);
    assert.equal(before,'PASS');
    const outcome=result.outcomes.find(o=>o.name===c.name);
    assert.deepEqual([outcome.before,outcome.after],[before,after]);
    assert.equal(outcome.status,after==='FAIL'?'REGRESSION':'PASS');
  }
  if(original) {
    // Reconstruct the exact outbound request without committing upstream snippets.
    const local=join(root,'.local/graph-study',id);
    const payload=JSON.parse(readFileSync(join(local,'payload.json')));
    assert.equal(hash(payload),lock.payloadHash);
    assert.equal(Buffer.byteLength(JSON.stringify(payload)),lock.bytes);
    assert.equal(hash([{role:'system',content:businessGuidance(payload)},
      {role:'user',content:JSON.stringify(payload)}]),trace.promptHash);
    assert.equal(git(join(local,'upstream'),'rev-parse','HEAD').trim(),e.setup.origin);
    const repo=join(local,'repo');
    const {base,target,file,prior,modified}=e.setup;
    const path='src/main/java/'+file;
    assert.equal(git(repo,'diff','--name-only',base,target).trim(),path);
    const source=git(repo,'show',base+':'+path);
    assert.equal(source,git(join(local,'upstream'),'show',e.setup.origin+':'+path));
    assert.equal(source.replace(prior,modified),git(repo,'show',target+':'+path));
    for(const ex of payload.context.excerpts){
      const sha=ex.side==='BASE'?base:target;
      const file='src/main/java/'+ex.method.split('#')[0].replaceAll('.','/')+'.java';
      const lines=git(repo,'show',sha+':'+file).split(/\r?\n/);
      assert.equal(lines.slice(ex.first-1,ex.first-1+ex.source.split('\n').length).join('\n'),ex.source);
    }
  }
  console.log(id,original?'original request and source verified':'offline records verified',
    e.bytes,'bytes',plan.cases.length,'tests',e.changeVerdict.status,
    e.outcomes.filter(o=>o.status==='REGRESSION').length,'regressions');
}
