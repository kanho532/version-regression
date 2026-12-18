import assert from 'node:assert/strict';
import { mkdtempSync,mkdirSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git,root,writeJson } from './runtime.mjs';
import { handleBusiness as act } from './business-junit-service.mjs';
import { providers, missingImports } from './junit-missing-imports.mjs';
import { classpath } from './junit-build.mjs';

const repo=mkdtempSync(join(root,'.local/cache-test-'));
process.env.REGRESSION_PROJECTS=join(repo,'projects.json');
process.env.VR_GENERATED_ARCHIVE=join(repo,'archive');
const projectId='labels';
writeJson(process.env.REGRESSION_PROJECTS,[{id:projectId,repo,catalog:'fixtures/empty-catalog.json'}]);
git(repo,'init','-q');
mkdirSync(join(repo,'src/main/java/labels'),{recursive:true});
function commit(prefix) {
  writeFileSync(join(repo,'src/main/java/labels/Format.java'),
    'package labels;\nimport com.github.javaparser.ast.expr.IntegerLiteralExpr;\npublic class Format {\n'+
    'public static String tag(int value){return "'+prefix+'" + new IntegerLiteralExpr(String.valueOf(value)).getValue();}\n}');
  git(repo,'add','src');
  git(repo,'-c','user.name=Test','-c','user.email=local@example.invalid','-c','commit.gpgsign=false','commit','-qm','label '+prefix);
  return git(repo,'rev-parse','HEAD').trim();
}
const base=commit('#'),target=commit('-'),fixed=commit('#');
const entries=providers(['com.github.javaparser.ast.expr.IntegerLiteralExpr','org.apache.commons.io.FileUtils','invalid.missing.Unknown']);
assert.equal(entries[0].candidates.length,1,'需要项目本地 Maven 缓存中的单一 JavaParser 版本');
assert.equal(entries[2].candidates.length,0);
if(entries[1].candidates.length>1) {
  writeFileSync(join(repo,'src/main/java/labels/Legends.java'),'package labels;\nimport org.apache.commons.io.FileUtils;\nclass Legends {}');
  git(repo,'add','src');
  const tree=git(repo,'write-tree').trim();
  const found=missingImports(repo,[{tree,build:{jars:[],modules:[]}}],
    [{attempts:[{diagnostics:'compiler.err.doesnt.exist: org.apache.commons.io'}]}]);
  assert.deepEqual(found.matches,[entries[1]]);
  assert.deepEqual(found.jars,[]);
}
console.log('Class providers',entries);
const spec={type:'labels.Format',method:'tag',mode:'STATIC',fields:[{name:'ordinal',type:'int',min:0,max:12}],
  returns:'String',expected:'"#" + ordinal',requirement:'序号前加井号',concept:'标签',count:1};
const scope={projectId,base,target,spec};
const {previewId}=await act('preview',scope);
const candidate=JSON.stringify({objective:'标签',methods:[{code:'@Test void testFirst() { verifyCase(1); }',risk:'首个序号'}]});
const draft=await act('draft',{...scope,previewId,candidate});
const report=await act('preflight',{planId:draft.planId});
assert.ok(report.repaired && report.compiled,JSON.stringify(report));
assert.ok(report.initial.every(s=>!s.compiled));
assert.ok(report.retry.every(s=>s.compiled));
const planId=report.repairedPlan;
const repaired=await act('review',{planId});
assert.deepEqual(draft.cases,repaired.cases);
assert.equal(repaired.code,draft.code);
assert.equal(repaired.recoveredJars[0].gav,entries[0].candidates[0]);
assert.throws(()=>classpath({jars:[{...repaired.recoveredJars[0],sha256:'0'.repeat(64)}]}),/变化/);
await assert.rejects(act('execute',{planId,approvedPlan:draft.planId,trustCode:true}),/审核/);
const outcome=await act('execute',{planId,approvedPlan:planId,trustCode:true});
assert.equal(outcome.outcomes[0].status,'REGRESSION');
const next=await act('reuse',{planId,runId:outcome.runId,target:fixed,confirmRules:true});
assert.deepEqual(repaired.recoveredJars,next.recoveredJars);
const restored=await act('execute',{planId:next.planId,approvedPlan:next.planId,trustCode:true});
assert.equal(restored.outcomes[0].status,'RECOVERED');
console.log('Cache repair and reuse passed',repo,report.compilationId);
