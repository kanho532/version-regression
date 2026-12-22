import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { projects } from './analysis-service.mjs';
import { root, git, generatedArchive } from './runtime.mjs';
import { PlanStore } from './plans.mjs';
import { fingerprint } from './plan-format.mjs';
import { generateFile } from './java-agent.mjs';
import { nativeRun, changeGoals } from './agent-maven.mjs';

const digest=z.string().regex(/^[a-f0-9]{64}$/);
const remote={allowRemote:z.literal(true),allowSource:z.literal(true)};
const schemas={
  preview:z.object({analysisId:digest}).strict(),
  draft:z.object({analysisId:digest,scopeId:digest,issue:z.string().trim().min(1).max(3000),...remote}).strict(),
  execute:z.object({planId:digest,approvedCode:digest,trustBuild:z.literal(true)}).strict(),
  improve:z.object({planId:digest,runId:digest,...remote}).strict(),
  review:z.object({planId:digest}).strict(),
  result:z.object({runId:digest}).strict()
};
const store=kind=>new PlanStore(join(generatedArchive(),'java-agent-'+kind));

async function context(analysisId){
  const {analysis}=new PlanStore(join(root,'.local/analyses')).read(analysisId);
  const project=(await projects()).find(p=>p.id===analysis.projectId);
  if(!project)throw Error('项目已移除');
  const repo=resolve(root,project.repo);
  const {baseSha:base,targetSha:target,module=''}=analysis;
  const prefix=module?module+'/':'';
  const poms=[base,target].map(sha=>git(repo,'--no-replace-objects','cat-file','blob',sha+':'+prefix+'pom.xml'));
  const framework=poms.map(p=>/junit-jupiter|spring-boot-starter-test/.test(p)?'JUnit Jupiter':
    /<artifactId>junit<\/artifactId>/.test(p)?'JUnit 4':'unknown, prefer Jupiter');
  const changes=Object.fromEntries(['base','target'].map(side=>[side,changeGoals(analysis,side).goals.slice(0,8)
    .map(g=>({type:g.type,method:g.signature,lines:g.ranges.slice(0,3)}))]));
  const view={analysisId,projectId:project.id,base,target,module,framework,changes,
    pomHashes:poms.map(p=>fingerprint(p)),sourceRoot:prefix+'src/main/java/'};
  const scopeId=fingerprint(JSON.stringify(view));
  return {repo,analysis,view:{...view,scopeId}};
}

function feedback(plan,run){
  if(run.approvedPlan!==plan.planId||run.result.codeHash!==plan.codeHash)throw Error('反馈记录与代码不一致');
  const {base,target,coverage}=run.result;
  const errors=[base,target].flatMap(v=>v.kind==='TEST_COMPILE'?
    v.error.split(/\r?\n/).filter(l=>/AgentRegressionTest\.java|symbol:|location:/.test(l))
      .map(l=>l.replace(/^.*AgentRegressionTest\.java/,'AgentRegressionTest.java').slice(0,240)).slice(0,5):[]);
  if(plan.round>=3)throw Error('已达到三轮上限');
  if(plan.code.length>10000)throw Error('生成文件过长，请下载后手动复核');
  if([base,target].some(v=>v.error&&v.kind!=='TEST_COMPILE'))throw Error('请先核对项目构建环境和报告');
  if(!errors.length&&(!base.stable||!target.stable||!coverage.gaps.length))throw Error('没有可处理的稳定覆盖缺口');
  if(!errors.length&&run.noGain)throw Error('上轮没有新增覆盖');
  return {task:errors.length?'REPAIR':'EXTEND',names:plan.names,code:plan.code,
    errors,gaps:errors.length?[]:coverage.gaps.slice(0,10)};
}

export async function agentAction(action,raw,options){
  if(!Object.hasOwn(schemas,action))throw Error('Unknown Agent action');
  const input=schemas[action].parse(raw);
  if(action==='result')return store('runs').read(input.runId);
  const prior=input.planId?store('plans').read(input.planId):undefined;
  if(action==='review')return prior;
  const {repo,analysis,view}=await context(prior?.analysisId??input.analysisId);
  if(action==='preview')return view;
  if(view.scopeId!==(prior?.scopeId??input.scopeId))throw Error('版本或构建已改变，请重新检查');
  if(action==='execute'){
    if(input.approvedCode!==prior.codeHash)throw Error('需要审核当前测试文件');
    const result=nativeRun(repo,analysis,prior);
    const a=prior.previousCoverage,b=result.coverage;
    const delta=a?{branches:b.covered-a.covered,lines:b.hit-a.hit}:undefined;
    const noGain=prior.task==='EXTEND'&&delta&&delta.branches<=0&&delta.lines<=0;
    const record={approvedPlan:prior.planId,result,delta,noGain};
    let next,stop;
    try{next=feedback(prior,record).task;}catch(e){stop=e.message;}
    const {planId:runId}=store('runs').save({...record,next,stop});
    return {...record,next,stop,runId};
  }
  const run=prior?store('runs').read(input.runId):undefined;
  const extra=prior?feedback(prior,run):undefined;
  const issue=prior?.issue??input.issue;
  const file=await generateFile({repo,base:view.base,target:view.target,module:view.module,
    changes:view.changes,framework:view.framework,issue,feedback:extra},options);
  if(prior?.codeHash===file.codeHash)throw Error('没有产生新的源码');
  return store('plans').save({...file,analysisId:view.analysisId,scopeId:view.scopeId,issue,
    round:prior?prior.round+1:0,task:extra?.task??'DRAFT',previousPlan:prior?.planId,
    previousRun:input.runId,previousCoverage:run?.result.coverage});
}

// Keep model and Maven work off the HTTP event loop. Only fixed actions are dispatched.
export function agentWorker(action,input){
  if(!Object.hasOwn(schemas,action))throw Error('Unknown Agent action');
  return new Promise((resolve,reject)=>{
    const child=execFile(process.execPath,[join(root,'scripts/agent-service.mjs'),action],
      {cwd:root,windowsHide:true,maxBuffer:8*1024*1024,timeout:1000000},(err,out,stderr)=>{
        if(err)return reject(Error(stderr.trim().slice(-1300)||'Agent 执行超时'));
        try{resolve(JSON.parse(out));}catch{reject(Error('Agent 返回记录无效'));}
      });
    child.stdin.on('error',reject);
    child.stdin.end(JSON.stringify(input));
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    let body='';
    for await(const data of process.stdin.setEncoding('utf8'))body+=data;
    console.log(JSON.stringify(await agentAction(process.argv[2],JSON.parse(body))));
  }catch(e){console.error(e.message);process.exitCode=1;}
}
