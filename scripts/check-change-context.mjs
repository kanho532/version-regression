import assert from 'node:assert/strict';
import { mkdtempSync,mkdirSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root,git,writeJson } from './runtime.mjs';
import { analyzeVersions } from './analysis-service.mjs';
import { handleBusiness as act } from './business-junit-service.mjs';
import { changeCoverage } from './change-coverage.mjs';
import { graphPayload } from './change-context.mjs';

const dir=mkdtempSync(join(root,'.local/graph-dev-'));
console.log('Independent graph check',dir);
const projectId='metrics';
process.env.REGRESSION_PROJECTS=join(dir,'projects.json');
process.env.VR_GENERATED_ARCHIVE=join(dir,'archive');
writeJson(process.env.REGRESSION_PROJECTS,[{id:projectId,repo:dir,catalog:'fixtures/empty-catalog.json'}]);
git(dir,'init','-q');
const src=join(dir,'src/main/java/metrics');
mkdirSync(src,{recursive:true});
function file(name,code){writeFileSync(join(src,name+'.java'),'package metrics;\n'+code+'\n');}
file('Pricing','public interface Pricing { int quote(int amount); }');
file('Quoter','public class Quoter implements Pricing { public int quote(int amount){ return Bands.cost(amount); } }');
file('Bill',[
  '@org.springframework.stereotype.Service public class Bill {',
  '  private final Pricing pricing;',
  '  public Bill(Pricing pricing){this.pricing=pricing;}',
  '  public int charge(int amount){ return pricing.quote(amount); }',
  '}'].join('\n'));
file('Meter',[
  'public class Meter {',
  '  public static int score(int n){',
  '    if(n<=0) return 0;',
  '    return Bands.cost(n);',
  '  }',
  '  public static int score(String s){return Bands.cost(s);}',
  '}'].join('\n'));
function commit(op) {
  file('Bands',[
    'public class Bands {',
    '  public static int cost(String s){return s.length();}',
    '  static int cost(int n){',
    '    if (n '+op+' 8) return 2;',
    '    return 1;',
    '  }',
    '  static int alternate(int n){ return Meter.score(n); }',
    '}'].join('\n'));
  git(dir,'add','src');
  git(dir,'-c','user.name=Check','-c','user.email=graph@example.invalid','-c','commit.gpgsign=false','commit','-qm','band');
  return git(dir,'rev-parse','HEAD').trim();
}
const base=commit('>='),target=commit('>'),fixed=commit('>=');
const {analysisId}=await analyzeVersions({projectId,base,target});
const info=await act('suggestions',{analysisId});
const {graphId}=info;
assert.deepEqual(info.existing,[]);
const bill=info.methods.find(m=>m.signature==='charge(int)');
assert.ok(bill.callsChanged);
assert.deepEqual(bill.spec.beans,['metrics.Quoter']);
assert.equal(bill.spec.mocks,undefined);
const entry=info.methods.find(m=>m.signature==='score(int)');
assert.ok(entry.callsChanged);
assert.equal(info.methods.find(m=>m.signature==='score(String)').callsChanged,false);
assert.equal(entry.routes.length,2);
const spec={...entry.spec,concept:'按等级计分',requirement:'independent oracle',expected:'n <= 0 ? 0 : n >= 8 ? 2 : 1',count:1};
const input={projectId,base,target,spec,analysisId,graphId,budget:4096};
const p=await act('preview',input);
const context=p.modelPayload.context;
assert.equal(p.payloadBytes,Buffer.byteLength(JSON.stringify(p.modelPayload)));
assert.ok(p.payloadBytes<=4096&&!JSON.stringify(context).includes(spec.requirement));
assert.ok(context.versions.every(v=>v.cycles===1&&v.pending===1&&v.dependencies.some(d=>d.action==='KEEP_REAL')));
assert.ok(context.excerpts.some(e=>e.source.includes('>= 8')));
assert.ok(context.excerpts.some(e=>e.source.includes('> 8')));
assert.throws(()=>graphPayload({profile:p.profile,repo:dir},{concept:'测'.repeat(1024)},p.focus,2048),/超出预算/);
assert.throws(()=>graphPayload({profile:p.profile,repo:dir},{},p.focus,10),/超出预算/);
const basic=await act('preview',{...input,budget:undefined});
assert.equal(basic.modelPayload.context,undefined);
const draft={...input,previewId:p.previewId};
await assert.rejects(act('draft',{...draft,allowRemote:true}),/单独授权/);
await assert.rejects(act('draft',{...draft,budget:8192,allowRemote:true}),/重新预览/);
const execute=async(planId)=>act('execute',{planId,approvedPlan:planId,trustCode:true});
async function test(n) {
  const candidate=JSON.stringify({objective:'边界验证',methods:[{risk:'输入边界',code:'@Test void testBand() { verifyCase('+n+'); }'}]});
  const plan=await act('draft',{...draft,candidate});
  const run=await execute(plan.planId);
  const pair={planId:plan.planId,runId:run.runId};
  const {catalogToken}=await act('promotion',pair);
  console.log(n,run.outcomes[0].status,run.changeVerdict);
  return {plan,run,save:{...pair,catalogToken,approvedPlan:plan.planId,confirmRegression:true}};
}
const miss=await test(0);
assert.equal(miss.run.outcomes[0].status,'PASS');
assert.equal(miss.run.changeVerdict.status,'MISS');
await assert.rejects(act('publish',miss.save),/未证实变更行/);
const springInput={...input,spec:{...bill.spec,count:1,concept:'报价',requirement:'等级',expected:'amount >= 8 ? 2 : 1'}};
const spring=await act('preview',springInput);
const real=await act('draft',{...springInput,previewId:spring.previewId,
  candidate:JSON.stringify({objective:'实装',methods:[{risk:'边界',code:'@Test void testPrice() { verifyCase(8); }'}]})});
assert.match(real.code,/register\(metrics.Quoter.class\)/);
assert.ok((await execute(real.planId)).changeVerdict.verified);
const hit=await test(8);
assert.equal(hit.run.outcomes[0].status,'REGRESSION');
assert.ok(hit.run.changeVerdict.verified);
assert.equal(hit.run.target.changes.rows[0].lines[0].line,5);
assert.equal(hit.run.target.changes.rows[0].type,'metrics.Bands');
const unknown=changeCoverage('<report/>',p.focus.versions[1],new Map());
assert.equal(unknown.status,'UNKNOWN');
await act('publish',hit.save);
const reused=await act('reuse',{planId:hit.plan.planId,runId:hit.run.runId,target:fixed,confirmRules:true});
assert.notEqual(reused.focus.graphId,graphId);
const recovery=await execute(reused.planId);
assert.ok(recovery.changeVerdict.verified);
assert.equal(recovery.outcomes[0].status,'RECOVERED');
writeJson(join(dir,'verified.json'),{input,fixed,miss:miss.save,hit:hit.save});
console.log('Verified cross-class change, cycle, overload, guarded miss, enrollment and reuse');
