import { join } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync, copyFileSync, existsSync } from 'node:fs';
import { root, git, run, writeJson } from './runtime.mjs';
import { freezeId } from './freeze-junit-lifecycle.mjs';
import { generateFile } from './java-agent.mjs';
import { nativeRun } from './agent-maven.mjs';
import { analyzeVersions } from './analysis-service.mjs';
import { PlanStore } from './plans.mjs';
import { fingerprint } from './plan-format.mjs';
import assert from 'node:assert/strict';

const [, , action, token]=process.argv;
const study=join(root,'.local/junit-agent-study');
const fixtures=join(root,'fixtures/java-agent');
const cases=JSON.parse(readFileSync(join(fixtures,'cases.json'),'utf8'));
const key=c=>c.set+'-'+c.id;
const save=(file,data)=>writeFileSync(file,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const hash=x=>fingerprint(JSON.stringify(x));
const read=f=>JSON.parse(readFileSync(f,'utf8'));
const locked=join(study,'sealed.json');
const dir=c=>join(study,key(c));
const source=c=>join(study,c.set);
const repo=c=>join(dir(c),'snapshot');
const outputs=c=>join(dir(c),'candidate.json');

function materialize(c,revision){
  // No checkout, worktree, upstream POM, tags, commit message, resources or
  // test files. The generator's local repo has precisely one synthetic commit.
  const local=repo(c);
  const tree=git(source(c),'ls-tree','-r','-z',revision,'--','src/main/java/').split('\0').filter(Boolean);
  assert.ok(tree.length);
  const ids={};
  for(const entry of tree){
    const m=/^100(?:644|755) blob ([0-9a-f]{40})\t(src\/main\/java\/(?:[\w-]+\/)*[\w-]+\.(?:java|html))$/.exec(entry);
    assert.ok(m);
    const [,id,path]=m;
    ids[path]=id;
    const blob=run('git',['-C',source(c),'cat-file','blob',id],{encoding:null});
    assert.equal(run('git',['-C',local,'hash-object','-w','--stdin'],{input:blob}).trim(),id);
  }
  assert.ok(Object.keys(ids).length);
  git(local,'read-tree','--empty');
  git(local,'-c','core.autocrlf=false','add','pom.xml');
  run('git',['-C',local,'update-index','--index-info'],{input:Object.entries(ids).map(([p,id])=>'100644 '+id+'\t'+p+'\n').join('')});
  git(local,'-c','user.name=Study','-c','user.email=study@example.invalid','-c','commit.gpgsign=false','commit','-qm','Production snapshot');
  const sha=git(local,'rev-parse','HEAD').trim();
  assert.equal(git(local,'rev-parse',sha+':src/main/java').trim(),
    git(source(c),'rev-parse',revision+':src/main/java').trim(),'source tree differs');
  return {sha,tree:git(local,'rev-parse',sha+':src/main/java').trim()};
}

if(action==='generate'){
  assert.equal(token,'--allow-remote');
  assert.ok(!existsSync(locked));
  // Prepare all buggy versions before the first paid request.
  for(const c of cases){
    const csv=readFileSync(join(study,c.set+'.csv'),'utf8');
    assert.ok(csv.includes([c.id,c.base,c.fixed,c.report].join(',')));
    mkdirSync(dir(c));
    git(dir(c),'init','-q','snapshot');
    copyFileSync(join(fixtures,'pom.xml'),join(repo(c),'pom.xml'));
    save(join(dir(c),'base.json'),materialize(c,c.base));
  }
  const candidates=[];
  for(const c of cases){
    process.env.VR_GENERATED_ARCHIVE=join(dir(c),'archive');
    const base=read(join(dir(c),'base.json'));
    assert.equal(git(repo(c),'rev-list','--count','--all').trim(),'1');
    const out={freezeId,id:key(c),base};
    try{
      out.file=await generateFile({repo:repo(c),base:base.sha,issue:c.issue,framework:'JUnit Jupiter 5.11.4, JDK 17, no third-party testing libraries. One short reproduction test preferred.'});
      console.log(key(c),out.file.steps.length,'requests',out.file.codeHash);
    }catch(e){
      out.generationError=e.message;
      console.log(key(c),out.generationError);
    }
    save(outputs(c),out);
    candidates.push(hash(out));
  }
  const seal={freezeId,candidates,time:new Date().toISOString()};
  save(locked,seal);
  console.log('Review all generated code before scoring',hash(seal));
}else if(action==='score'){
  const seal=read(locked);
  assert.equal(token,hash(seal));
  assert.equal(freezeId,seal.freezeId);
  assert.deepEqual(seal.candidates,cases.map(c=>hash(read(outputs(c)))));
  for(const c of cases){
    const out=read(outputs(c));
    if(!out.file)continue;
    const projectId=key(c);
    const record=join(dir(c),'score.json');
    if(existsSync(record))continue;
    process.env.REGRESSION_PROJECTS=join(dir(c),'projects.json');
    process.env.VR_GENERATED_ARCHIVE=join(dir(c),'archive');
    writeJson(process.env.REGRESSION_PROJECTS,[{id:projectId,repo:repo(c),catalog:'fixtures/empty-catalog.json'}]);
    const local=repo(c);
    const base=out.base.sha;
    if(git(local,'rev-parse','HEAD').trim()===base){
      save(join(dir(c),'fixed.json'),materialize(c,c.fixed));
    }
    const fixed=read(join(dir(c),'fixed.json'));
    const target=fixed.sha;
    const {analysisId}=await analyzeVersions({projectId,base,target});
    const {analysis}=new PlanStore(join(root,'.local/analyses')).read(analysisId);
    const result=nativeRun(local,analysis,out.file);
    const resolved=result.outcomes.some(o=>o.status==='RECOVERED')&&result.outcomes.every(o=>o.after==='PASS')
      &&result.base.stable&&result.target.stable;
    save(record,{seal:token,fixed,analysisId,result,resolved});
    console.log(projectId,resolved,result.outcomes,result.coverage.hit,result.coverage.total,
      result.base.error?.slice(0,400),result.target.error?.slice(0,400));
  }
}else throw Error('generate --allow-remote | score <reviewed seal>');
