import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, git, writeJson } from './runtime.mjs';
import { handleBusiness as act } from './business-junit-service.mjs';
import { analyzeVersions } from './analysis-service.mjs';
import { recognizeSource } from './junit-author.mjs';
import { progress } from './junit-feedback.mjs';

const dir=mkdtempSync(join(root,'.local/author-dev-'));
console.log('Author test',dir);
const projectId='routing';
process.env.REGRESSION_PROJECTS=join(dir,'projects.json');
process.env.VR_GENERATED_ARCHIVE=join(dir,'archive');
writeJson(process.env.REGRESSION_PROJECTS,[{id:projectId,repo:dir,catalog:'fixtures/empty-catalog.json'}]);
git(dir,'init','-q');
const src=join(dir,'src/main/java/routing');
mkdirSync(src,{recursive:true});
function source(name,body){writeFileSync(join(src,name+'.java'),'package routing;\n'+body+'\n');}
source('Span','public record Span(int distance) { public static Span from(int d){return new Span(d);} }');
source('Route','public record Route(Span span) {}');
source('Price','public interface Price { int rate(int d); }');
function commit(op){
  source('Quote',[
    'public class Quote {',
    '  private final Price price;',
    '  public Quote(Price price){this.price=price;}',
    '  public int calculate(Route route){',
    '    int d=price.rate(route.span().distance());',
    '    if(d '+op+' 15) return 5;',
    '    return 1;',
    '  }',
    '}'].join('\n'));
  git(dir,'add','src');
  git(dir,'-c','user.name=Developer','-c','user.email=dev@example.invalid','-c','commit.gpgsign=false','commit','-qm','range');
  return git(dir,'rev-parse','HEAD').trim();
}
const base=commit('>='),target=commit('>'),fixed=commit('>=');
const spec={type:'routing.Quote',method:'calculate',mode:'SPRING',beans:[],
  fields:[{name:'distance',type:'int',min:10,max:20}],
  args:[{type:'routing.Route',properties:['span'],create:[{type:'routing.Span',properties:['distance'],create:['distance']}]}],
  mocks:[{type:'routing.Price',stubs:[{method:'rate',args:['distance'],returns:'distance'}]}],
  returns:'int',concept:'距离收费',expected:'distance >= 15 ? 5 : 1',requirement:'independent rule',count:1};
const {analysisId}=await analyzeVersions({projectId,base,target});
const {graphId}=await act('suggestions',{analysisId});
const scope={projectId,base,target,spec,analysisId,graphId,budget:8192,author:true};
const preview=await act('preview',scope);
const {previewId,profile}=preview;
assert.ok(preview.author&&preview.payloadBytes<=8192);
await assert.rejects(act('draft',{...scope,previewId,allowRemote:true}),/单独授权/);
await assert.rejects(act('draft',{...scope,author:undefined,previewId,allowRemote:true,allowCode:true}),/重新预览/);
function method(d,factory='from'){
  return {args:[d],risk:'boundary',code:'@Test void testCost'+d+'() { var s = routing.Span.'+factory+'('+d+'); '+
    'var route = new routing.Route(s); org.mockito.Mockito.when(mock0.rate('+d+')).thenReturn('+d+'); '+
    'assertEquals(EXPECTED, subject.calculate(route)); }'};
}
const candidate=method(10);
const read=(code,repair)=>recognizeSource(profile,JSON.stringify({objective:'cost',methods:[{...candidate,code}]}),[],repair);
for(const code of ['System.exit(0);','assertEquals(EXPECTED, EXPECTED);','return;','/*','\\u000a'])
  assert.throws(()=>read(candidate.code.replace('assertEquals',code+'assertEquals')));
assert.throws(()=>read(candidate.code.replace('from(10)','from(11)')));
assert.throws(()=>read(candidate.code,[{name:'testCost10',args:[11]}]));
assert.throws(()=>read(candidate.code.replace('thenReturn(10)','thenReturn(11)')));
assert.throws(()=>read(candidate.code.replace('calculate','other')));
const calls=[];
const liveRepair=process.argv.includes('--live-repair');
const originalFetch=globalThis.fetch;
const originalKey=process.env.DEEPSEEK_API_KEY;
process.env.DEEPSEEK_API_KEY='sk-offline';
globalThis.fetch=async(url,{body})=>{
  const payload=JSON.parse(JSON.parse(body).messages[1].content);
  assert.ok(Buffer.byteLength(JSON.stringify(payload))<=8192);
  assert.ok(!JSON.stringify(payload).includes('independent rule')&&!JSON.stringify(payload).includes(spec.expected));
  calls.push(payload.task);
  if(payload.task==='REPAIR')assert.match(payload.errors.flat().join(' '),/compiler.err/);
  if(payload.task==='EXTEND')assert.ok(payload.gaps.some(g=>g.missed>0));
  const methods=payload.task==='AUTHOR'?[method(10,'unavailable')]:
    payload.task==='REPAIR'?[candidate]:[method(15),method(16)];
  return Response.json({choices:[{message:{content:JSON.stringify({objective:'pricing',methods})}}]});
};
const draft=await act('draft',{...scope,previewId,allowCode:true,allowRemote:true});
let planId=draft.planId;
assert.equal((await act('preflight',{planId})).compiled,false);
assert.deepEqual(calls,['AUTHOR']);
if(liveRepair){
  if(originalKey)process.env.DEEPSEEK_API_KEY=originalKey;
  else delete process.env.DEEPSEEK_API_KEY;
  globalThis.fetch=originalFetch;
}
const report=await act('preflight',{planId,allowFeedback:true});
assert.ok(report.repaired,JSON.stringify(report));
planId=report.repairedPlan;
console.log('javac repair',report.feedback);
if(liveRepair){
  assert.ok(report.feedback.length);
  const reviewed=await act('review',{planId});
  console.log('Live diagnostic repair of deliberately broken draft',reviewed.code);
  process.exit(0);
}
const run=id=>act('execute',{planId:id,approvedPlan:id,trustCode:true});
await assert.rejects(act('execute',{planId,approvedPlan:draft.planId,trustCode:true}));
const first=await run(planId);
console.log('First measurement',first.progress);
assert.equal(first.progress.totals.covered,2);
assert.equal(first.progress.totals.branches,4);
const extend={planId,runId:first.runId,allowCode:true,allowRemote:true};
await assert.rejects(act('extend',{...extend,allowCode:false}));
await assert.rejects(act('extend',{...extend,planId:draft.planId}));
const more=await act('extend',extend);
assert.deepEqual(more.plan.methods[0],{...candidate,name:'testCost10'});
assert.match(progress(more,first).stop,/没有新增/);
const result=await run(more.planId);
assert.equal(result.progress.delta.branches,2);
assert.equal(result.progress.gaps.length,0);
assert.deepEqual(result.outcomes.map(o=>o.status),['PASS','REGRESSION','PASS']);
const promotion=await act('promotion',{planId:more.planId,runId:result.runId});
const published=await act('publish',{planId:more.planId,runId:result.runId,approvedPlan:more.planId,
  catalogToken:promotion.catalogToken,confirmRegression:true});
assert.ok(published.caseId.startsWith('JG-'));
await assert.rejects(act('extend',{...extend,planId:more.planId,runId:result.runId}),/无可测/);
const reuse=await act('reuse',{planId:more.planId,runId:result.runId,target:fixed,confirmRules:true});
assert.equal(reuse.codeHash,more.codeHash);
assert.equal((await act('review',{planId:reuse.planId})).codeHash,more.codeHash);
assert.deepEqual(calls,['AUTHOR','REPAIR','EXTEND']);
console.log('Author, diagnosis, measured extension and reuse passed',result.progress);
