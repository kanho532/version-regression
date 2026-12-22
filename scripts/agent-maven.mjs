import { join, dirname, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, existsSync, readFileSync, writeFileSync, copyFileSync, lstatSync, realpathSync, rmSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { root, java, git, run } from './runtime.mjs';
import { validModule } from './module-inventory.mjs';
import { libraries } from './junit-libraries.mjs';
import { parseReport } from './surefire.mjs';
import { changeCoverage } from './change-coverage.mjs';
import { checkFile } from './java-agent.mjs';
import { fingerprint } from './plan-format.mjs';

const bundledMaven=join(root,'.local/tools/apache-maven-3.9.11');
const cache=join(root,'.local/m2');
function mavenHome(){
  const candidates=[bundledMaven,process.env.MAVEN_HOME,process.env.M2_HOME].filter(Boolean);
  for(const dir of (process.env.PATH||process.env.Path||'').split(process.platform==='win32'?';':':')){
    if(!dir)continue;
    if(existsSync(join(dir,'mvn.cmd'))||existsSync(join(dir,'mvn')))candidates.push(resolve(dir,'..'));
  }
  const found=candidates.find(dir=>existsSync(join(dir,'boot'))&&existsSync(join(dir,'bin/m2.conf')));
  if(!found)throw Error('未找到可用的 Maven 目录，请安装至 .local/tools/apache-maven-3.9.11 或配置 MAVEN_HOME / PATH');
  return found;
}
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>
  /^(Path|SystemRoot|JAVA_HOME|TEMP|TMP|LANG|COMSPEC|PATHEXT)$/i.test(k)));

// Use raw blobs, never git hooks, filters, links or files from the developer's worktree.
function checkout(repo,sha,dir){
  if(!/^[a-f0-9]{40}$/.test(sha))throw Error('Invalid commit');
  const files=[],seen=new Set();
  for(const entry of git(repo,'--no-replace-objects','ls-tree','-rz',sha).split('\0')){
    if(!entry)continue;
    const m=/^100(?:644|755) blob ([a-f0-9]{40})\t(.+)$/u.exec(entry);
    if(!m||m[2].split('/').some(s=>!s||/[\\:\x00-\x1f]|[. ]$/.test(s)||/^\.git$/i.test(s)))
      throw Error('Unsupported Git entry, unsafe path or link');
    if(/^(?:[^/]+\/)*target\//.test(m[2])&&!m[2].includes('src/'))continue;
    const path=resolve(dir,m[2]);
    if(!path.startsWith(dir+sep)||seen.has(path.toLowerCase()))throw Error('Duplicate or invalid path');
    seen.add(path.toLowerCase());
    files.push({path,id:m[1]});
  }
  for(let i=0;i<files.length;i+=128){
    const group=files.slice(i,i+128);
    const data=run('git',['-C',repo,'--no-replace-objects','cat-file','--batch'],{encoding:null,
      input:group.map(f=>f.id+'\n').join(''),maxBuffer:96*1024*1024});
    let pos=0;
    for(const f of group){
      const end=data.indexOf(10,pos);
      const h=/^([a-f0-9]+) blob (\d+)$/.exec(data.toString('ascii',pos,end));
      if(!h||h[1]!==f.id)throw Error('Git blob mismatch');
      pos=end+1+Number(h[2]);
      if(data[pos]!==10)throw Error('Truncated Git blob');
      mkdirSync(dirname(f.path),{recursive:true});
      writeFileSync(f.path,data.subarray(end+1,pos++),{flag:'wx'});
    }
  }
}

export function changeGoals(analysis,side){
  const goals=[];
  const old=side==='base';
  for(const c of analysis.changes)for(const m of c.methods){
    const loc=old?m.before:m.after;
    if(!loc)continue;
    const file=analysis.files.find(f=>(old?f.oldPath:f.newPath)===loc.path);
    const ranges=(file?.edits??[]).map(e=>[Math.max(loc.startLine,old?e.oldStart:e.newStart),
      Math.min(loc.endLine+1,old?e.oldEndExclusive:e.newEndExclusive)]).filter(([a,b])=>a<b);
    if(ranges.length)goals.push({type:c.type,signature:m.signature,path:loc.path,ranges});
  }
  return {goals:goals.slice(0,80),omittedGoals:Math.max(0,goals.length-80)};
}

function round(repo,sha,module,plan,focus,measure){
  const home=mavenHome();
  const parent=realpathSync(tmpdir()),dir=mkdtempSync(join(parent,'vr-maven-'));
  const cwd=join(dir,module);
  const lib=libraries();
  const opts={cwd:dir,stdio:'pipe',timeout:150000,maxBuffer:8388608,env};
  try{
    checkout(repo,sha,dir);
    const pomHash=fingerprint(readFileSync(join(cwd,'pom.xml')));
    const type=(plan.packageName?plan.packageName+'.':'')+'AgentRegressionTest';
    const source=join(cwd,'src/test/java',type.replaceAll('.','/')+'.java');
    mkdirSync(dirname(source),{recursive:true});
    writeFileSync(source,plan.code,{flag:'wx'});
    const agent=join(cwd,'vr-agent.jar');
    if(measure)copyFileSync(lib.agent,agent,1);
    const agentArg='-javaagent:'+agent+'=destfile=vr-hits.exec';
    const argLine=/\s/.test(agentArg)?'"'+agentArg+'"':agentArg;
    const args=['-Dfile.encoding=UTF-8','-Duser.language=en','-Dmaven.home='+home,
      '-Dmaven.multiModuleProjectDirectory='+dir,'-Dclassworlds.conf='+join(home,'bin/m2.conf'),
      '-cp',join(home,'boot','*'),'org.codehaus.plexus.classworlds.launcher.Launcher',
      '--offline','--batch-mode','--no-transfer-progress','-Dmaven.repo.local='+cache,
      ...(module?['-pl',module,'-am']:[]),'-Dtest='+type,'-Dsurefire.failIfNoSpecifiedTests=false',
      '-Dmaven.test.failure.ignore=true',...(measure?['-DargLine='+argLine]:[]),'test'];
    try{run(java,args,opts);}
    catch(e){
      const log=String(e.stdout||e.stderr||e.message).replaceAll(dir,'<project>').replaceAll(root,'<app>');
      const diagnostics=log.split(/\r?\n/).filter(l=>l.includes('[ERROR]')).slice(0,14).join('\n')||log.slice(-1300);
      return {sha,pomHash,error:diagnostics.slice(0,2000),kind:log.includes('AgentRegressionTest.java:')?'TEST_COMPILE':'BUILD'};
    }
    const report=join(cwd,'target/surefire-reports/TEST-'+type+'.xml');
    if(!existsSync(report))return {sha,pomHash,error:'未找到生成测试的 Surefire 报告',kind:'NO_REPORT'};
    const raw=readFileSync(report,'utf8');
    // JUnit 5 Surefire appends injected parameter types such as method(Path) to testcase@name.
    const rows=parseReport(raw).map(r=>({...r,test:r.test.replace(/\([^)]*\)$/,'')})).sort((a,b)=>a.test.localeCompare(b.test));
    const expected=plan.names.map(n=>type+'#'+n).sort();
    if(!isDeepStrictEqual(rows.map(r=>r.test).sort(),expected))throw Error('Surefire 名单与已审核测试不一致');
    const result={sha,pomHash,rows,reportHash:fingerprint(raw)};
    if(measure){
      const hits=join(cwd,'vr-hits.exec'),classes=join(cwd,'target/classes');
      if(!existsSync(hits)||!existsSync(classes))result.coverageError='没有 JaCoCo 数据，请检查 Surefire fork 与 argLine';
      else{
        run(java,['-jar',lib.cli,'report',hits,'--classfiles',classes,'--xml','coverage.xml'],opts);
        const xml=readFileSync(join(dir,'coverage.xml'),'utf8');
        result.coverageHash=fingerprint(xml);
        result.changes=changeCoverage(xml,focus,new Set(focus.goals.filter(g=>
          existsSync(join(classes,g.type.replaceAll('.','/')+'.class'))).map(g=>g.type)));
      }
    }
    return result;
  }finally{
    if(dirname(dir)===parent&&realpathSync(dir)===dir&&!lstatSync(dir).isSymbolicLink())rmSync(dir,{recursive:true,force:true});
  }
}

export function nativeRun(repo,analysis,plan){
  const module=analysis.module||'';
  if(!validModule(module)||!plan.codeHash||!isDeepStrictEqual(checkFile(plan.code),
    {packageName:plan.packageName,names:plan.names,codeHash:plan.codeHash}))throw Error('测试文件与记录不符');
  const sides={};
  for(const side of ['base','target']){
    const sha=side==='base'?analysis.baseSha:analysis.targetSha;
    const focus=changeGoals(analysis,side);
    const first=round(repo,sha,module,plan,focus,true);
    sides[side]=first;
    if(first.error)continue;
    const second=round(repo,sha,module,plan,focus,false);
    first.repeat={rows:second.rows,error:second.error,reportHash:second.reportHash};
    first.stable=!second.error&&isDeepStrictEqual(first.rows,second.rows);
  }
  const {base,target}=sides;
  const type=(plan.packageName?plan.packageName+'.':'')+'AgentRegressionTest';
  const expected=plan.names.map(n=>type+'#'+n).sort();
  const outcomes=expected.map(test=>{
    const prev=base.rows?.find(r=>r.test===test),next=target.rows?.find(r=>r.test===test);
    const before=prev?.status,after=next?.status;
    const status=!base.stable||!target.stable?'INCONCLUSIVE':
      !['PASS','FAIL','ERROR'].includes(before)||!['PASS','FAIL','ERROR'].includes(after)?'INCONCLUSIVE':
      before==='PASS'?(after==='PASS'?'PASS':'REGRESSION'):after==='PASS'?'RECOVERED':'BOTH_FAIL';
    return {test,before,after,status,detail:next?.error??prev?.error??target.error??base.error};
  });
  const gaps=[];
  let hit=0,total=0,branches=0,covered=0,unknown=0;
  for(const [side,v] of Object.entries(sides)){
    if(!v.changes){unknown++;continue;}
    unknown+=v.changes.omitted;
    for(const r of v.changes.rows){
      unknown+=r.ambiguous+Math.max(0,r.total-r.lines.length)+Number(!r.total);
      for(const line of r.lines){
        total++;hit+=Number(line.covered>0);
        branches+=line.branchesMissed+line.branchesCovered;
        covered+=line.branchesCovered;
        if(!line.covered||line.branchesMissed)gaps.push({side,type:r.type,method:r.signature,line:line.line,missed:line.branchesMissed});
      }
    }
  }
  return {codeHash:plan.codeHash,...sides,outcomes,coverage:{hit,total,covered,branches,unknown,gaps}};
}
