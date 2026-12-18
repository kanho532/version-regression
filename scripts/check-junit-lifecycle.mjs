import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { git, root, writeJson } from './runtime.mjs';
import { handleBusiness as act } from './business-junit-service.mjs';
import { analyzeVersions, draftPlan } from './analysis-service.mjs';

const repo = mkdtempSync(join(root,'.local/lifecycle-'));
process.env.REGRESSION_PROJECTS = join(repo,'projects.json');
process.env.VR_GENERATED_ARCHIVE = join(repo,'archive');
const projectId = 'transit';
writeJson(process.env.REGRESSION_PROJECTS,[{ id: projectId, repo, catalog: 'fixtures/empty-catalog.json' }]);
git(repo,'init','-q');
function file(path,data) {
  mkdirSync(dirname(join(repo,path)),{recursive:true});
  writeFileSync(join(repo,path),data);
}
const pom = artifact => '<groupId>org.sample</groupId><artifactId>' + artifact + '</artifactId><version>1</version>';
file('pom.xml','<project>'+pom('parent')+'<modules><module>types</module><module>app</module></modules></project>');
file('types/pom.xml','<project>'+pom('types')+'</project>');
file('app/pom.xml','<project>'+pom('app')+'<dependencies><dependency>'+pom('types')+'</dependency></dependencies></project>');
file('types/src/main/java/transit/Rates.java','package transit; public interface Rates { int fee(int stops); }');
file('app/src/main/java/transit/Trip.java','package transit; public final class Trip { private final int stops; private Trip(int stops){ this.stops=stops; } public static Trip of(int s){return new Trip(s);} public int stops(){return stops;} }');
function commit(op) {
  file('app/src/main/java/transit/Fare.java', 'package transit;\n' +
    '@org.springframework.stereotype.Service public class Fare {\n' +
    ' private final Rates rates;\n public Fare(Rates rates){this.rates=rates;}\n' +
    ' private boolean far(int s){return (long)s ' + op + ' 7L;}\n' +
    ' private boolean premium(Trip t){return far(t.stops());}\n' +
    ' public int total(Trip t){if(premium(t)) return rates.fee(t.stops())+3; return rates.fee(t.stops());}\n}');
  git(repo,'add','app','types','pom.xml');
  git(repo,'-c','user.name=Test','-c','user.email=local@example.invalid','-c','commit.gpgsign=false','commit','-qm','fare '+op);
  return git(repo,'rev-parse','HEAD').trim();
}
const base=commit('>='), target=commit('>'), fixed=commit('>=');
const options={projectId,base,target,module:'app'};
const {analysisId}= await analyzeVersions(options);
const info=await act('suggestions',{analysisId});
assert.equal(info.methods[0].mode,'SPRING');
const spec={module:'app',type:'transit.Fare',method:'total',mode:'SPRING',
  fields:[{name:'stops',type:'int',min:1,max:10},{name:'price',type:'int',min:1,max:3}],
  args:[{type:'transit.Trip',create:['stops'],properties:['stops']}],
  mocks:[{type:'transit.Rates',name:'rates',stubs:[{method:'fee',args:['stops'],returns:'price'}]}],
  returns:'int',count:1,requirement:'七站起加三元',concept:'路程附加费',expected:'stops >= 7 ? price + 3 : price'};
const input={projectId,base,target,spec,analysisId,graphId:info.graphId};
const preview=await act('preview',input);
console.log(repo, preview.profile.versions[0].build, preview.branches.decisions.length,preview.branches.skipped);
assert.ok(preview.branches.decisions.length);
const candidate=JSON.stringify({objective:'短途',methods:[{code:'@Test void testOne() { verifyCase(1,2); }',risk:'首站'}]});
await assert.rejects(act('draft',{...input,previewId:preview.previewId,candidate:candidate.replace('verifyCase','fail(); verifyCase')}));
const first=await act('draft',{...input,previewId:preview.previewId,candidate});
const added=await act('supplement',{planId:first.planId});
assert.ok(added.cases.some(c=>c.args[0]===7));
const report=await act('preflight',{planId:added.planId});
console.log(JSON.stringify(report.initial[0].attempts).slice(-800),report.repaired);
assert.ok(report.repaired && report.compiled);
const planId=report.repairedPlan;
const repaired=await act('review',{planId});
assert.deepEqual(repaired.cases,added.cases);
assert.match(repaired.code,/Trip\.of/);
await assert.rejects(act('execute',{planId,approvedPlan:added.planId,trustCode:true}),/审核/);
const ticket=await act('authorize',{planId,approvedPlan:planId,trustCode:true});
const run=await act('authorized',{planId,ticket:ticket.ticket});
await assert.rejects(act('authorized',{planId,ticket:ticket.ticket}),/EEXIST/);
console.log(run.outcomes.map(o=>o.status),run.target.coverage);
assert.ok(run.outcomes.some(o=>o.status==='REGRESSION'));
const {runId}=run;
const {catalogToken}=await act('promotion',{planId,runId});
const publish={planId,runId,catalogToken,approvedPlan:planId};
await assert.rejects(act('publish',publish),/回归/);
publish.confirmRegression=true;
await assert.rejects(act('publish',{...publish,catalogToken:'0'.repeat(64)}),/目录/);
const saved=await act('publish',publish);
assert.equal((await act('publish',publish)).duplicate,true);
const analysis=await analyzeVersions({...options,base:target,target:fixed});
const rec=analysis.junitRecommendations[0];
assert.equal(rec?.available,true,JSON.stringify(rec));
assert.equal(rec.caseId,saved.caseId);
const draft=draftPlan(analysis);
assert.ok(draft.items.some(i=>i.caseId===saved.caseId && i.recommended));
const next=await act('reuse',{planId,runId,target:fixed,confirmRules:true});
assert.equal(next.codeHash,repaired.codeHash);
const replay=await act('execute',{planId:next.planId,approvedPlan:next.planId,trustCode:true});
assert.ok(replay.outcomes.some(o=>o.status==='RECOVERED'));
const renewed={planId:next.planId,runId:replay.runId};
const continuation=await act('publish',{...renewed,approvedPlan:next.planId,catalogToken:(await act('promotion',renewed)).catalogToken});
assert.equal(continuation.continued,true);
assert.equal((await analyzeVersions({...options,base:fixed,target})).junitRecommendations[0].planId,next.planId);
writeJson(join(repo,'verified.json'),{input,candidate,analysisId:analysis.analysisId,planId,runId,target:fixed});
console.log('PASS',repo);
