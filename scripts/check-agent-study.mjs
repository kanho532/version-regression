import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { freezeId } from './freeze-junit-lifecycle.mjs';
import { root, git } from './runtime.mjs';
import { readTrace } from './plan-trace.mjs';
import { fingerprint, readProposal } from './plan-format.mjs';
import { maxBytes, maxRequests, sourceIndex } from './java-agent.mjs';

const data=join(root,'fixtures/java-agent');
const local=join(root,'.local/junit-agent-study');
const original=process.argv.includes('--original');
const read=p=>readFileSync(p,'utf8').replaceAll('\r\n','\n');
const json=p=>JSON.parse(read(p));
const hash=v=>fingerprint(JSON.stringify(v));
const seal=json(join(data,'sealed.json'));
const tasks=json(join(data,'cases.json'));
assert.equal(freezeId,seal.freezeId);
assert.equal(seal.candidates.length,tasks.length);
let hits=0,cost=0;
for(const [i,c] of tasks.entries()){
  const id=c.set+'-'+c.id,dir=join(data,id),candidate=json(join(dir,'candidate.json'));
  assert.equal(hash(candidate),seal.candidates[i]);
  assert.equal(candidate.id,id);
  assert.equal(candidate.freezeId,freezeId);
  const {base,file}=candidate;
  const traces=join(dir,'model-traces');
  const records=existsSync(traces)?readdirSync(traces).filter(s=>s.endsWith('.json')):[];
  assert.ok(records.length<=maxRequests);
  for(const name of records){
    const trace=readTrace(name.slice(0,-5),dir);
    assert.equal(trace.provider,'DEEPSEEK');
    assert.ok(Date.parse(trace.time)<=Date.parse(seal.time));
    cost+=trace.usage.total_tokens??0;
  }
  if(!file){
    assert.ok(candidate.generationError);
    console.log(id,'GENERATION FAILED',candidate.generationError);
    continue;
  }
  const score=json(join(dir,'score.json'));
  const {result,fixed}=score;
  assert.equal(score.seal,hash(seal));
  assert.equal(result.codeHash,file.codeHash);
  assert.equal(file.codeHash,fingerprint(file.code));
  assert.equal(read(join(dir,'AgentRegressionTest.java')),file.code);
  assert.equal(file.profile.base,base.sha);
  assert.equal(file.profile.target,undefined);
  assert.equal(file.profile.context,hash({issue:c.issue,framework:'JUnit Jupiter 5.11.4, JDK 17, no third-party testing libraries. One short reproduction test preferred.',
    sides:['base'],classes:json(join(dir,'classes.json'))}));
  assert.equal(result.base.sha,base.sha);
  assert.equal(result.target.sha,fixed.sha);
  assert.equal(file.steps.length,records.length);
  assert.ok(file.readBytes<=48000);
  let index;
  if(original){
    const snapshot=join(local,id,'snapshot');
    for(const [version,ref] of [[base,c.base],[fixed,c.fixed]]){
      assert.equal(git(join(local,c.set),'rev-parse',ref+':src/main/java').trim(),version.tree);
      assert.equal(git(snapshot,'rev-parse',version.sha+':src/main/java').trim(),version.tree);
    }
    assert.equal(git(snapshot,'rev-list','--count',base.sha).trim(),'1');
    index=sourceIndex(snapshot,base.sha);
    assert.deepEqual(index.names.slice(0,64),json(join(dir,'classes.json')));
  }
  const tools=new Set();
  for(const step of file.steps){
    const trace=readTrace(step.traceId,dir);
    assert.equal(trace.profileHash,hash(file.profile));
    assert.ok(step.bytes<=maxBytes);
    if(step.error){assert.equal(trace.outcome,'REJECTED');continue;}
    assert.equal(trace.promptHash,step.promptHash);
    const reply=readProposal(trace.replies.at(-1)).draft;
    if(step.queries){
      const queries=reply.queries.map(q=>({side:'base',...q}));
      assert.deepEqual(queries,step.queries);
      for(const q of queries){
        assert.equal(q.side,'base');
        tools.add(q.tool);
        if(index){
          const item={query:q,data:index.read(q)};
          if(Buffer.byteLength(JSON.stringify(item))<=6000&&file.readBytes<42000)
            assert.ok(step.observations.some(o=>o.hash===hash(item)),'observation mismatch '+id+' '+q.type);
        }
      }
    }else{
      assert.equal(reply.code,file.code);
      assert.equal(reply.reason,file.reason);
    }
  }
  assert.ok(tools.has('graph')&&tools.has('source'));
  for(const side of [result.base,result.target]){
    if(side.error)continue;
    assert.equal(side.rows.length,file.names.length);
    if(side.stable)assert.deepEqual(side.repeat.rows,side.rows);
    for(const row of side.rows)assert.ok(file.names.includes(row.test.split('#').at(-1)));
  }
  const resolved=!!(result.base.stable&&result.target.stable&&result.target.rows.every(t=>t.status==='PASS')&&
    result.base.rows.some(t=>['FAIL','ERROR'].includes(t.status)));
  assert.equal(resolved,score.resolved);
  hits+=Number(resolved);
  console.log(id,file.steps.length,'requests',result.outcomes.map(o=>o.status),
    result.coverage.hit+'/'+result.coverage.total,'changed lines',resolved?'F2P':'UNRESOLVED');
}
console.log(hits+'/'+tasks.length,'resolved, tokens',cost);
