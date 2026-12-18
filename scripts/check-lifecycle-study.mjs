import { freezeId } from './verify-lifecycle-v3.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { git, root } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';
import { checkTrace, readTrace } from './plan-trace.mjs';
import { recognizeBusiness } from './business-junit-design.mjs';
import { expression } from './java-decisions.mjs';

const study=join(root,'.local/lifecycle-study');
const dest=join(root,'fixtures/junit-lifecycle');
const capture=process.argv.includes('--capture');
const original=capture||process.argv.includes('--original');
const hash=obj=>fingerprint(JSON.stringify(obj));
const read=path=>JSON.parse(readFileSync(path,'utf8'));
const ids=['greet','mysql','codec'];
const stats={acceptedFirst:0,compiled:0,regressions:0,restored:0,modelTokens:0};
function save(path,data) {
  if (capture) {
    mkdirSync(join(path,'..'),{recursive:true});
    writeFileSync(path,data,{flag:'wx'});
  }
  assert.equal(fingerprint(readFileSync(path,'utf8').replaceAll('\r\n','\n')),fingerprint(data));
}
function archived(record) {
  const {planId,...body}=record;
  assert.equal(hash(body),planId);
}
function execution(run,plan,document) {
  archived(document);
  const {runId,...result}=run;
  assert.equal(runId,document.planId);
  assert.equal(document.approvedPlan,plan.planId);
  assert.deepEqual(document.result,result);
  assert.equal(run.codeHash,fingerprint(plan.code));
  const sides=[run.base,run.target];
  assert.deepEqual(sides.map(s=>s.sha),plan.profile.versions.map(v=>v.sha));
  for (const side of sides) {
    assert.equal(side.stable,true);
    assert.ok(side.coverage.some(m=>m.instructions>0));
    assert.equal(side.rounds.length,2);
    const [a,b]=side.rounds;
    assert.deepEqual(a.rows,b.rows);
    assert.equal(a.testSetHash,b.testSetHash);
    for (const r of side.rounds) {
      assert.equal(r.started,plan.cases.length);
      assert.equal(r.failed,r.rows.filter(t=>t.status==='FAIL').length);
      assert.deepEqual(r.rows.map(t=>t.test).sort(),plan.cases.map(c=>'GeneratedRegressionTest#'+c.name+'()').sort());
    }
  }
  for (const [i,c] of plan.cases.entries()) {
    const [x,y]=sides.map(s=>s.rounds[0].rows.find(t=>t.test==='GeneratedRegressionTest#'+c.name+'()').status);
    const row=result.outcomes[i];
    assert.ok(['PASS','FAIL'].includes(x)&&['PASS','FAIL'].includes(y));
    assert.deepEqual([row.name,row.before,row.after,row.status],[c.name,x,y,x===y?'PASS':x==='PASS'?'REGRESSION':'RECOVERED']);
    assert.ok(x==='PASS'||y==='PASS');
  }
}
function collect(id) {
  const repo=join(study,id);
  const dir=join(study,id+'-proof');
  const data=Object.fromEntries(readdirSync(dir).filter(f=>f.endsWith('.json')).sort().map(f=>[f.slice(0,-5),read(join(dir,f))]));
  const {input:{base,target},fixed,path,sample,tree,mutated}=data.protocol;
  assert.ok(!git(repo,'ls-tree','-r','--name-only',base).split('\n').filter(Boolean).some(p=>!p.match(/^(complete\/)?(pom\.xml|src\/main\/java\/.*)$/)));
  assert.equal(git(repo,'rev-parse',base+'^{tree}').trim(),tree);
  assert.equal(git(repo,'rev-parse',fixed+'^{tree}').trim(),tree);
  const src=(sample.module?sample.module+'/':'')+'src/main/java';
  assert.equal(git(repo,'rev-parse',base+':'+src).trim(),git(repo,'rev-parse',sample.commit+':'+src).trim());
  assert.equal(git(repo,'diff','--name-only',base,target).trim(),path);
  assert.equal(git(repo,'rev-parse',target+':'+path).trim(),mutated);
  assert.equal(git(repo,'cat-file','blob',base+':'+path).replace(sample.before,sample.after),git(repo,'cat-file','blob',target+':'+path));
  const archive=join(study,'archive');
  data.trace=readTrace(data.draft.traceId,archive);
  const record=(kind,key)=>({planId:key,...read(join(archive,'business-junit-'+kind,key+'.json'))});
  if (data.enrollment) {
    data.runRecord=record('runs',data['draft-run'].runId);
    data.replayRecord=record('runs',data.replay.runId);
    data.binding=record('bindings',data.enrollment.caseId.slice(3));
    const links=join(archive,'business-junit-bindings');
    data.continuation=readdirSync(links).filter(f=>f.endsWith('.json')).map(f=>record('bindings',f.slice(0,-5)))
      .find(b=>b.root===data.binding.planId && b.runId===data.replay.runId);
  }
  return data;
}

for (const id of ids) {
  const dir=join(dest,id);
  const path=join(dir,'evidence.json');
  const data=original?collect(id):read(path);
  save(path,JSON.stringify(data,null,2)+'\n');
  const {protocol,analysis,draft,trace,preview}=data;
  assert.equal(protocol.freezeId,freezeId);
  assert.deepEqual(analysis.initial.items,[]);
  assert.equal(analysis.entry.type,draft.profile.spec.type);
  assert.equal(analysis.analysis.analysisId,draft.analysisId);
  assert.equal(draft.profile.spec.method,protocol.sample.spec.method);
  assert.deepEqual(draft.profile.versions.map(v=>v.sha),[protocol.input.base,protocol.input.target]);
  assert.deepEqual(draft.profile,preview.profile);
  archived(draft);
  const traceFile=join(dest,'model-traces',draft.traceId+'.json');
  save(traceFile,JSON.stringify(trace,null,2)+'\n');
  assert.equal(trace.provider,'DEEPSEEK');
  checkTrace(draft,dest);
  assert.deepEqual(recognizeBusiness(draft.profile,trace.replies.at(-1),false).plan,draft.plan);
  for (const reply of trace.replies.slice(0,-1)) assert.throws(()=>recognizeBusiness(draft.profile,reply,false));
  const spec=protocol.sample.spec;
  const oracle=expression(spec.expected,spec.fields.map(f=>f.name));
  assert.equal(draft.cases.length,spec.count);
  for (const [i,c] of draft.cases.entries()) {
    assert.equal(c.source,'MODEL');
    assert.deepEqual(c.args,draft.plan.methods[i].args);
    assert.equal(c.expected,oracle(c.args));
  }
  if (trace.attempts.length===1) stats.acceptedFirst++;
  stats.modelTokens+=trace.usage.total_tokens;
  for (const name of data.supplement?['draft','supplement']:['draft']) {
    const plan=data[name];
    archived(plan);
    assert.equal(fingerprint(plan.code),plan.codeHash);
    save(join(dir,name,'GeneratedRegressionTest.java'),plan.code);
    const {compilationId,...diagnostic}=data[name+'-compile'];
    assert.equal(hash(diagnostic),compilationId);
    assert.equal(diagnostic.originalPlan,plan.planId);
    assert.equal(diagnostic.initial.length,2);
    for (const side of diagnostic.initial) assert.equal(side.attempts.at(-1).ok,side.compiled);
  }
  if (!data['draft-compile'].compiled) {
    assert.ok(!data.enrollment&&!data['draft-run']&&!data['supplement-run']);
    assert.ok(data['draft-compile'].initial.some(s=>s.attempts.some(a=>a.diagnostics)));
    console.log(id,'COMPILE_FAILURE',trace.usage.total_tokens);
    continue;
  }
  stats.compiled++;
  const {enrollment,recommended,next,replay,binding,continuation,continued}=data;
  const run=data['draft-run'];
  execution(run,draft,data.runRecord);
  archived(next);
  archived(binding);
  archived(continuation);
  assert.equal('JG-'+binding.planId,enrollment.caseId);
  assert.equal(binding.runId,run.runId);
  assert.equal(binding.originPlan,draft.planId);
  assert.equal(recommended.rec.caseId,enrollment.caseId);
  assert.equal(recommended.rec.available,true);
  assert.ok(recommended.draft.items.some(i=>i.caseId===enrollment.caseId&&i.recommended));
  assert.deepEqual(next.reuse,{planId:draft.planId,runId:run.runId});
  assert.equal(next.code,draft.code);
  assert.deepEqual(next.cases,draft.cases);
  assert.deepEqual(next.profile.versions.map(v=>v.sha),[protocol.input.target,protocol.fixed]);
  execution(replay,next,data.replayRecord);
  assert.deepEqual(run.target.rounds[0].rows,replay.base.rounds[0].rows);
  assert.equal(continued.caseId,enrollment.caseId);
  assert.equal(continued.version,enrollment.version);
  assert.equal(continuation.runId,replay.runId);
  assert.equal(continuation.root,binding.planId);
  assert.equal(continuation.originPlan,next.planId);
  const changed=run.outcomes.filter(o=>o.status==='REGRESSION').map(o=>o.name);
  assert.deepEqual(replay.outcomes.filter(o=>o.status==='RECOVERED').map(o=>o.name),changed);
  if(changed.length) stats.regressions++;
  if(changed.length&&continued.continued) stats.restored++;
  console.log(id,trace.usage.total_tokens,changed,enrollment.caseId);
}
console.log(stats);
