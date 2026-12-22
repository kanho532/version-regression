import { createEditor } from './junit-editor.js';
import { agentPanel } from './java-agent.js';
import { showImpact, showMatches, showReview, showPreview, showDiagnostics, showResults, localCandidate } from './junit-view.js';

const el = name => document.getElementById('bj-' + name);
const dialog = document.getElementById('bj');
const pretty = value => JSON.stringify(value, null, 2);
const example = { type: 'demo.FeeService', method: 'charge', mode: 'SPRING', beans: ['demo.RateProvider'],
  fields: [{ name: 'units', type: 'int', min: 0, max: 100 }], args: [{ type: 'demo.Order', create: ['units'], properties: ['units'] }],
  returns: 'int', concept: '按数量计费', requirement: '每件 2 元，满 20 件减 5 元', expected: 'units * 2 - (units >= 20 ? 5 : 0)', count: 4 };
let preview, plan, runId, impact, catalogToken, checkedPlan;
let busy=false, advanced=false, eligible=false;
const steps = ['range','change','matches','config','review-source','run','feedback','library'];
const titles = ['选版本','看变更','匹配','生成','审阅','执行','对比','入库'];
const editor=createEditor(el('form'),()=>{
  advanced=false;
  invalidate();
  el('spec').value=pretty(editor.read(false));
});
function status(text,error=false) {
  el('status').textContent=text;
  el('status').dataset.error=String(error);
}
function step(number,scroll=true) {
  for(const [i,button] of [...el('steps').children].entries()) {
    button.disabled=!!el(steps[i]).closest('[hidden]');
    if(i===number-1) button.setAttribute('aria-current','step');
    else button.removeAttribute('aria-current');
  }
  if(scroll&&dialog.open) el(steps[number-1]).scrollIntoView({block:'start'});
}
titles.forEach((title,i)=>{
  const button=document.createElement('button');
  button.textContent=(i+1)+' '+title;
  button.onclick=()=>step(i+1);
  el('steps').append(button);
});
async function request(path,data) {
  const res=await fetch(data&&path!=='analyze'?'/api/business-junit/'+path:'/api/'+path,data&&
    {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const reply=await res.json();
  if(!res.ok) throw Error(reply.error||'操作未完成');
  return reply;
}
async function task(message,fn) {
  if(busy)return;
  busy=el('content').disabled=true;
  dialog.setAttribute('aria-busy','true');
  status(message);
  try { await fn(); }
  catch(e) {status(e.message,true);}
  finally {
    busy=el('content').disabled=false;
    dialog.removeAttribute('aria-busy');
    controls();
  }
}
function action(id,message,fn,event='click') {
  el(id).addEventListener(event,()=>task(message,fn));
}
const agent=agentPanel({el,action,request,status,impact:()=>impact,task});
function controls() {
  agent.enabled();
  const mode=el('mode').value;
  el('mode').disabled=!!preview?.author;
  el('extend').disabled=!runId||!el('send-gaps').checked;
  el('local').hidden=mode!=='local';
  el('remote').hidden=mode!=='remote';
  el('draft').disabled=!preview||mode==='remote'&&(!el('consent').checked||preview.budget&&!el('code-consent').checked);
  el('draft').textContent=mode==='remote'?'用 AI 生成缺失测试':mode==='auto'?'本地生成缺失测试':'校验候选并生成测试';
  el('preview').disabled=!el('project').value||(!advanced&&el('form').hidden);
  el('download').disabled=!plan||!el('approved').checked;
  el('execute').disabled=el('authorize').disabled=el('download').disabled||!el('trust').checked;
  el('execute').textContent=plan&&checkedPlan===plan.planId?'执行已通过预检的计划':'一键编译、修复并执行';
  el('publish').disabled=!catalogToken||!eligible||el('download').disabled||(!el('keep').hidden&&!el('confirm').checked);
  if(eligible) el('verdict').textContent='将整组 '+plan.cases.length+' 条测试与当前方法关联。'+
    (el('approved').checked?'':'请先在第 5 步核对并勾选审核。');
  el('reuse').disabled=!runId||!el('next').value||el('next').value===el('target').value;
  el('scan').disabled=!el('base').value||!el('target').value||el('base').value===el('target').value;
}
function clearRun() {
  el('send-gaps').checked=false;
  el('iteration').hidden=true;
  runId=catalogToken=undefined;
  eligible=false;
  el('confirm').checked=false;
  el('output').hidden=true;
  el('saved').textContent='';
}
function invalidate(reviewOnly=false) {
  el('fix').checked=false;
  plan=checkedPlan=undefined;
  clearRun();
  el('review').hidden=el('diagnostic').hidden=el('ticket').hidden=true;
  el('repair').replaceChildren();
  el('ticket').textContent='';
  el('approved').checked=el('trust').checked=false;
  el('code-consent').checked=false;
  if(!reviewOnly){
    preview=undefined;
    el('compose').hidden=true;
    el('consent').checked=false;
    status('请核对业务规则，检查后再生成测试。');
  }
  controls();
  step(4,false);
}
function clearForm() {
  el('author').checked=false;
  el('context').value='';
  el('graph-options').hidden=true;
  advanced=false;
  el('spec').value=el('candidate').value='';
  el('form').hidden=true;
  el('advanced').open=false;
  el('guide').hidden=false;
  invalidate();
}
function resetRange() {
  agent.reset();
  impact=undefined;
  el('impact').hidden=true;
  clearForm();
  step(1,false);
  status('选择不同的基线和目标版本，分析变更并匹配测试。');
}
function scope() {
  return {projectId:el('project').value,base:el('base').value,target:el('target').value};
}
function getSpec() {
  if(!advanced&&el('form').hidden)throw Error('请先粘贴业务规格或选择方法。');
  if(!advanced) return editor.read();
  try {
    const value=JSON.parse(el('spec').value);
    if (!value||typeof value!=='object'||Array.isArray(value))throw Error();
    return value;
  } catch {throw Error('高级业务规格 JSON 无效，请检查格式或重新选择方法。');}
}
function form(spec) {
  editor.load(spec);
  el('graph-options').hidden=!impact?.graphId;
  el('spec').value=pretty(spec);
  el('guide').hidden=true;
  el('advanced').open=false;
  advanced=false;
  invalidate();
}
function selectValue(id,value) {
  const field=el(id);
  if(![...field.options].some(o=>o.value===value)) field.add(new Option(value||'根目录',value));
  field.value=value;
}
async function modules(selected) {
  const {projectId,base,target}=scope();
  el('module').replaceChildren(new Option('根目录',''));
  if(!projectId||!base||!target)return;
  try {
    const data=await request('modules?'+new URLSearchParams({projectId,base,revision:target}));
    const rows=data.modules.filter(m=>m.javaFiles||m.base?.javaFiles);
    for(const row of rows.filter(m=>m.module)) el('module').add(new Option(row.module+' · 生产文件变化 '+row.production.total,row.module));
    const changed=rows.filter(m=>m.production.total>0);
    selectValue('module',selected??(changed.length===1?changed[0].module:rows[0]?.module??''));
    el('range-hint').textContent=rows.length+' 个 Java 模块 · '+changed.length+' 个包含生产源码变更';
  }catch(e){
    if(selected)selectValue('module',selected);
    el('range-hint').textContent='模块读取失败 · '+e.message;
  }
}
async function revisions(pair) {
  resetRange();
  const project=el('project').value;
  const items=project?await request('revisions?projectId='+encodeURIComponent(project)):[];
  for(const id of ['base','target','next']) {
    el(id).replaceChildren(...items.map(v=>new Option(v.sha.slice(0,9)+' · '+v.subject,v.sha)));
  }
  if(items.length>1) el('base').selectedIndex=1;
  if(pair) {
    selectValue('base',pair.base);
    selectValue('target',pair.target);
  }
  await modules(pair?.module);
  if(items.length<2&&!pair)status('请先登记至少有两个提交的项目。');
}
async function history() {
  const items=await request('history',{});
  el('history').replaceChildren(...items.flatMap(p=>[null,...p.runs].map(run=>new Option(
    [p.projectId,p.method,p.planId.slice(0,8),run?new Date(run.time).toLocaleString():'计划'].join(' · '),
    p.planId+'/'+(run?.runId??'')))));
  el('restore').disabled=!items.length;
  if(plan)el('history').value=plan.planId+'/'+(runId??'');
}
async function inspect(analysisId) {
  const data=await request('suggestions',{analysisId});
  el('project').value=data.projectId;
  await revisions(data);
  impact=data;
  el('impact').hidden=false;
  showImpact(data);
  await agent.refresh();
  status('已完成变更分析，请查看匹配结果并选择方法。');
  step(2);
}
async function open(analysisId) {
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
  resetRange();
  const projects=await request('projects');
  el('project').replaceChildren(...projects.map(id=>new Option(id,id)));
  await history();
  if(analysisId)await inspect(analysisId);
  else await revisions();
}
for(const id of ['open','start']) action(id,'读取登记项目…',()=>open());
window.addEventListener('junit-analysis',({detail})=>task('检查影响范围与可复用证据…',()=>open(detail)));
el('close').onclick=()=>dialog.close();
dialog.oncancel=e=>{if(busy)e.preventDefault();};
dialog.onclose=()=>{
  agent.reset();
  el('fix').checked=el('send-gaps').checked=false;
  el('trust').checked=el('approved').checked=el('consent').checked=el('code-consent').checked=false;
  el('ticket').textContent='';
};
action('project','读取提交…',()=>revisions(),'change');
for(const id of ['base','target']) action(id,'读取模块…',async()=>{resetRange();await modules();},'change');
el('module').onchange=resetRange;
for(const id of ['consent','code-consent','approved','trust','confirm','next']) el(id).onchange=controls;
el('context').onchange=()=>invalidate();
el('author').onchange=()=>{
  if(el('author').checked&&!el('context').value)el('context').value='8192';
  invalidate();
};
el('send-gaps').onchange=controls;
action('scan','正在分析双版本变更与现有测试…',async()=>{
  const {analysis}=await request('analyze',{...scope(),module:el('module').value,depth:3});
  await inspect(analysis.analysisId);
});
el('method').onchange=()=>{
  clearForm();
  showMatches(impact);
  status('已切换入口，请核对匹配结果。');
  step(3,false);
};
el('bind').onclick=()=>{
  form(impact.methods[el('method').selectedIndex].spec);
  status('已读取方法签名，数字范围为示例。请核对输入、构造方式和独立预期。');
  step(4);
};
el('spec').oninput=()=>{
  advanced=true;
  el('form').hidden=true;
  invalidate();
  status('正在使用高级规格。可载入表单继续编辑或直接预览。');
};
el('spec').placeholder=pretty(example);
el('candidate').placeholder=pretty({objective:'低边界',methods:[{risk:'零输入',code:'@Test void testLow() { verifyCase(0); }'}]});
action('import','载入规格…',async()=>{
  const value=getSpec();
  try {form(value);}
  catch {
    el('form').hidden=true;
    advanced=true;
    invalidate();
    throw Error('规格结构无法载入，请检查字段、构造参数和 Mock 列表。');
  }
  status('已载入表单，请核对后检查规则与分支缺口。');
  step(4);
});
el('example').onclick=()=>{form(example);step(4);};
el('mode').onchange=()=>{el('consent').checked=false;invalidate(true);};
el('candidate').oninput=()=>invalidate(true);
action('preview','正在检查独立规则和双版本分支…',async()=>{
  invalidate();
  const spec=getSpec();
  const input={...scope(),analysisId:impact?.analysisId,graphId:impact?.graphId,
    budget:Number(el('context').value)||undefined,author:impact&&el('author').checked||undefined,spec};
  const data=await request('preview',input);
  if(data.author)el('mode').value='remote';
  preview={...data,input};
  showPreview(data);
  el('compose').hidden=false;
  status('预览已完成。请选择 AI 或本地生成，发送前请核对数据。');
  el('compose').scrollIntoView({block:'start'});
});

function review(p) {
  invalidate(true);
  plan=p;
  el('fix-label').hidden=!p.author||!!p.reuse;
  el('review').hidden=false;
  el('origin').textContent=[p.projectId,p.profile.spec.mode,p.model||'本地候选',p.cases.length+' 条',
    p.reuse?'复用':p.repairOf?'已修复':p.parentPlanId?'已补测':'原始计划',p.planId.slice(0,12)].join(' · ');
  if(p.recoveredJars?.length)el('origin').textContent+=' · 审核新增本地依赖 '+p.recoveredJars.map(j=>j.gav).join('，');
  el('source').textContent=p.code;
  if(p.author)el('origin').textContent+=' · AI 直接编写 Java · 补测 '+(p.iteration?.round??0)+' 轮';
  el('cases').textContent=pretty({planId:p.planId,versions:p.profile.versions,recoveredJars:p.recoveredJars,repairOf:p.repairOf,
    objective:p.plan.objective,cases:p.cases,usage:p.usage});
  const count=p.branches.additions.length;
  el('add').hidden=!!p.author||!count||!!p.parentPlanId||!!p.reuse;
  el('add').textContent='加入 '+count+' 条分支补测';
  showReview(p);
  if(preview)showPreview({...preview,branches:p.branches});
  status('请检查源码、输入、风险和独立判据。');
  step(5);
}
async function restore(p) {
  el('project').value=p.projectId;
  const [base,target]=p.profile.versions.map(v=>v.sha);
  await revisions({base,target,module:p.profile.spec.module||''});
  form(p.profile.spec);
  review(p);
}
action('draft','正在生成测试方法…',async()=>{
  const mode=el('mode').value;
  const args=mode==='remote'?{allowRemote:el('consent').checked,allowCode:preview.budget?el('code-consent').checked:undefined}:
    {candidate:mode==='auto'?localCandidate(preview):el('candidate').value};
  el('consent').checked=false;
  invalidate(true);
  review(await request('draft',{...preview.input,previewId:preview.previewId,...args}));
  await history();
});
action('add','正在补充静态条件和边界…',async()=>{
  review(await request('supplement',{planId:plan.planId}));
  await history();
});
action('resume','核对复用来源…',async()=>{
  const {planId,runId}=impact.generated.find(g=>g.caseId===el('recommended').value);
  await restore(await request('reuse',{planId,runId,target:impact.target,analysisId:impact.analysisId,graphId:impact.graphId,confirmRules:true}));
  await history();
});
action('restore','核对本地归档…',async()=>{
  const [planId,id]=el('history').value.split('/');
  await restore(await request('review',{planId}));
  if(id) {
    const record=await request('result',{runId:id});
    if(record.approvedPlan!==planId)throw Error('运行与计划不匹配');
    await results(record.result,id);
  }
});
const approved=()=>({planId:plan.planId,approvedPlan:el('approved').checked?plan.planId:''});
action('download','核对源码…',async()=>{
  const file=await request('export',approved());
  const link=document.createElement('a');
  link.download=file.name;
  link.href=URL.createObjectURL(new Blob([file.code],{type:'text/plain;charset=utf-8'}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  status('已导出 '+file.name);
});
async function preflight() {
  const original=plan.planId;
  const allowFeedback=plan.author&&!plan.reuse&&el('fix').checked||undefined;
  el('fix').checked=false;
  const report=await request('preflight',{planId:original,allowFeedback});
  if(report.originalPlan!==original)throw Error('编译记录与计划不一致');
  if(report.repaired) {
    review(await request('review',{planId:report.repairedPlan}));
    await history();
  }
  showDiagnostics(report);
  checkedPlan=report.compiled?plan.planId:undefined;
  if(!report.compiled||report.repaired) {
    el('approved').checked=el('trust').checked=false;
    status(report.repaired?'已生成修复计划，请重新审核源码和依赖后执行。':'未通过编译，请查看诊断并修改配置。',!report.compiled);
    step(6);
    return false;
  }
  status('两侧编译通过。');
  return true;
}
action('check','正在预检并尝试修复…',preflight);
action('execute','正在预检两个版本并尝试自动修复…',async()=>{
  const data={...approved(),trustCode:el('trust').checked};
  clearRun();
  el('trust').checked=false;
  if(checkedPlan!==plan.planId && !(await preflight()))return;
  if(data.planId!==plan.planId||data.approvedPlan!==plan.planId||!data.trustCode)throw Error('请重新审批当前计划');
  status('预检已通过，正在执行双版本复测并采集覆盖率…');
  const result=await request('execute',data);
  await results(result,result.runId);
  await history();
});
async function results(result,id) {
  clearRun();
  runId=id;
  el('output').hidden=false;
  eligible=showResults(result,plan);
  if(result.progress){
    const {round,totals:t,gaps,delta,count,stop}=result.progress;
    el('iteration').hidden=false;
    el('progress').textContent='第 '+round+' 轮 · 双版本变更分支 '+t.covered+'/'+t.branches+
      ' · 变更行 '+t.hit+'/'+t.lines+(delta?' · 较上轮增加 '+delta.branches+' 个分支、'+delta.lines+' 行':'')+
      (t.unknown?' · 无法判定 '+t.unknown+' 项':'');
    el('gaps').replaceChildren(...gaps.slice(0,12).map(g=>{
      const p=document.createElement('p');
      p.textContent=(g.side==='target'?'目标':'基线')+' · '+g.type+'#'+g.method+' · 第 '+g.line+' 行 · '+
        (g.missed?'未命中 '+g.missed+' 个分支':'未执行');
      return p;
    }));
    if(stop)el('gaps').append(document.createTextNode(stop));
    el('more').hidden=!!stop;
    el('extend').textContent='按实测缺口补测 '+count+' 条';
  }
  el('keep').hidden=!result.outcomes.some(o=>o.status==='REGRESSION');
  if(el('next').value===el('target').value) {
    const other=[...el('next').options].find(o=>o.value!==el('target').value);
    if(other)el('next').value=other.value;
  }
  step(7);
  const promotion=await request('promotion',{planId:plan.planId,runId});
  catalogToken=promotion.catalogToken;
  el('saved').textContent='用例目录版本 '+promotion.version;
  status('已保存执行记录 '+id.slice(0,12));
}
action('extend','按实测分支缺口追加测试…',async()=>{
  if(!el('send-gaps').checked)throw Error('请先确认本次外发范围');
  el('send-gaps').checked=false;
  review(await request('extend',{planId:plan.planId,runId,allowRemote:true,allowCode:true}));
  await history();
});
action('reuse','核对复用判据…',async()=>{
  const next=await request('reuse',{planId:plan.planId,runId,target:el('next').value,confirmRules:true});
  await restore(next);
  await history();
});
action('authorize','签发审批…',async()=>{
  const ticket=await request('authorize',{...approved(),trustCode:el('trust').checked});
  el('trust').checked=false;
  el('ticket').hidden=false;
  el('ticket').textContent=pretty(ticket);
  status('仅限对应计划，十分钟内一次有效。请妥善保管审批凭据。');
});
action('publish','核验双版本复测与覆盖…',async()=>{
  const saved=await request('publish',{...approved(),catalogToken,runId,confirmRegression:el('confirm').checked});
  catalogToken=undefined;
  el('saved').textContent=[saved.duplicate?'已存在':saved.continued?'已续存复用证据':'已入库',saved.caseId,'目录版本 '+saved.version].join(' · ');
  status('已保存。以上次目标为新基线再次分析，可查看复用推荐。');
  step(8);
});
