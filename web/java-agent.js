// Render untrusted model text and Maven messages as text only.
// Both entry points use the same catalog and require a fresh execution review.
export function agentLibrary({el, api, task, status, state, restore}) {
  const make = (tag, text) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  };
  const choices = make('select');
  choices.setAttribute('aria-label', '可复用的 Agent 测试');
  const reuse = make('button', '确认原规则仍适用，复用并审阅');
  const save = make('button', '确认整组测试入库');
  reuse.type = save.type = 'button';
  const confirm = make('input');
  confirm.type = 'checkbox';
  const label = make('label');
  label.append(confirm, '已核对业务规则，确认保留目标版本中失败的测试');
  const note = make('p');
  const matches = el('matches'), library = el('library');
  matches.append(choices, reuse);
  library.append(label, save, note);
  confirm.onchange = () => { save.disabled = !label.hidden && !confirm.checked; };
  function scope(view) {
    const options = view.recommended.filter(r => r.available);
    choices.replaceChildren(...options.map(r => new Option(r.title, r.caseId)));
    matches.hidden = !options.length;
  }
  function result(record) {
    const {base, target, outcomes} = record.result;
    const hit = (target.changes?.rows.length ? target : base).changes?.hit;
    const eligible = base.stable && target.stable && base.changes && target.changes && hit &&
      outcomes.every(o => ['PASS','REGRESSION','RECOVERED'].includes(o.status) &&
        [o.before, o.after].every(s => ['PASS','FAIL'].includes(s)));
    confirm.checked = false;
    label.hidden = !eligible || !outcomes.some(o => o.status === 'REGRESSION');
    save.hidden = !eligible;
    save.textContent = state().plan.reuse ? '确认续存本次复测' : '确认整组测试入库';
    confirm.onchange();
    note.textContent = eligible ? '按实测命中的变更类关联整份测试。下次请以本次目标版本为基线分析。'
      : '入库需要双侧稳定复测、变更行命中，且无运行异常、跳过或双侧失败。';
  }
  reuse.onclick = () => task('正在核对原测试与本次基线…', async () => {
    const {analysisId, scopeId} = state().view;
    const draft = await api('reuse', { analysisId, scopeId, caseId: choices.value, confirmRules: true });
    await restore(draft);
    status('已复用原测试源码，请重新审阅并授权本次双版本执行。');
  });
  save.onclick = () => task('正在核对执行证据并入库…', async () => {
    const {view, plan, run} = state();
    const saved = await api('publish', { planId: plan.planId, runId: run.runId, approvedCode: plan.codeHash,
      catalogToken: view.catalogToken, confirmRegression: confirm.checked });
    note.textContent = (saved.duplicate ? '已入库，无需重复保存' : saved.continued ? '已续存' : '已入库') +
      ' · ' + saved.caseId.slice(0, 15) + ' · 目录版本 ' + saved.version;
    save.disabled = true;
    label.hidden = true;
    status(note.textContent);
  });
  return {scope, result};
}

export function agentPanel({el,action,request,status,impact,task}){
  let view,plan,run;
  const api=(op,input)=>request('agent/'+op,input);
  const library=agentLibrary({el:id=>el('agent-'+id), api, task, status,
    state:()=>({view,plan,run}), restore:async p=>{el('agent-issue').value=p.issue;show(p);await refresh();}});
  const pretty=value=>JSON.stringify(value,null,2);
  function showScope(v){
    view=v;
    library.scope(v);
    el('agent-scope').textContent=[view.projectId,view.base.slice(0,9)+' → '+view.target.slice(0,9),
      view.sourceRoot,view.framework.join(' / ')].join(' · ');
    el('agent-input').hidden=false;
    el('agent-details').textContent=pretty(view);
  }
  const statusLabel={REGRESSION:'新增回归',RECOVERED:'失败转通过',PASS:'双侧通过',BOTH_FAIL:'双侧失败',INCONCLUSIVE:'无法判定'};
  const statusTone={REGRESSION:'fail',RECOVERED:'good',PASS:'good',BOTH_FAIL:'warn',INCONCLUSIVE:'muted'};
  function showRun(record){
    run=record;
    library.result(record);
    const {base,target,coverage:c,outcomes}=run.result;
    el('agent-result').hidden=false;
    el('agent-coverage').textContent='双版本变更行 '+c.hit+'/'+c.total+' · 分支 '+c.covered+'/'+c.branches+
      ' · 未判定 '+c.unknown+(run.delta?' · 比上轮多 '+run.delta.lines+' 行、'+run.delta.branches+' 个分支':'');
    const cards=el('agent-cards');
    if(cards){
      const items=[];
      const mk=(tag,text,cls)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
      const cov=mk('div',undefined,'ai-cov-card');
      const linePct=c.total?Math.round(100*c.hit/c.total):100;
      const brPct=c.branches?Math.round(100*c.covered/c.branches):100;
      const bar1=mk('div',undefined,'bj-bar');
      const p1=document.createElement('progress');p1.max=Math.max(1,c.total);p1.value=c.hit;
      bar1.append(mk('span','变更行 '+c.hit+'/'+c.total+(c.total?' ('+linePct+'%)':'')),p1);
      const bar2=mk('div',undefined,'bj-bar');
      const p2=document.createElement('progress');p2.max=Math.max(1,c.branches);p2.value=c.covered;
      bar2.append(mk('span','变更分支 '+c.covered+'/'+c.branches+(c.branches?' ('+brPct+'%)':'')),p2);
      cov.append(bar1,bar2);
      items.push(cov);
      for(const o of outcomes){
        const card=mk('div',undefined,'ai-outcome-item tone-'+(statusTone[o.status]||'muted'));
        const head=mk('div',undefined,'ai-outcome-head');
        head.append(mk('code',o.test.split('#').at(-1)),mk('span',statusLabel[o.status]||o.status,'ai-badge tone-'+(statusTone[o.status]||'muted')));
        const meta=mk('div','基线 '+(o.before??'未知')+' → 目标 '+(o.after??'未知'),'ai-outcome-meta');
        card.append(head,meta);
        if(o.detail)card.append(mk('small',o.detail));
        items.push(card);
      }
      cards.replaceChildren(...items);
    }
    const lines=[base,target].map((v,i)=>(i?'目标':'基线')+' · '+(v.error||v.coverageError||(v.stable?'两次结果一致':'结果不稳定')));
    for(const o of outcomes)lines.push(o.test+' · '+(o.before??'未知')+' → '+(o.after??'未知')+' · '+o.status+' '+(o.detail??''));
    if(run.stop)lines.push(run.stop);
    el('agent-report').textContent=lines.join('\n');
    el('agent-misses').textContent=pretty(c.gaps);
    el('agent-next').hidden=!run.next;
    el('agent-improve').textContent=run.next==='REPAIR'?'按编译诊断修复':'按未覆盖分支追加测试';
  }
  async function refresh(){
    const analysisId=impact()?.analysisId;
    if(!analysisId){el('agent-history-box').hidden=true;return;}
    try{
      const {plans}=await api('list',{analysisId,limit:30});
      el('agent-history').replaceChildren(...plans.flatMap(p=>[null,...p.runs].map(r=>new Option(
        ['第 '+p.round+' 轮',p.names.length+' 条',p.planId.slice(0,8),r?new Date(r.savedAt).toLocaleString():'仅计划'].join(' · '),
        p.planId+'/'+(r?.runId??'')))));
      el('agent-history-box').hidden=!plans.length;
      if(plan)el('agent-history').value=plan.planId+'/'+(run?.runId??'');
    }catch{el('agent-history-box').hidden=true;}
  }
  function reset(scope=true){
    plan=run=undefined;
    if(scope){
      view=undefined;
      el('agent-input').hidden=true;
      el('agent-issue').value='';
      el('agent-history-box').hidden=true;
    }
    el('agent-review').hidden=el('agent-result').hidden=true;
    for(const field of ['send','approve','again'])el('agent-'+field).checked=false;
  }
  function show(p){
    reset(false);
    plan=p;
    el('agent-review').hidden=false;
    el('agent-java').textContent=p.code;
    el('agent-reason').textContent=p.reason;
    el('agent-calls').textContent=pretty(p.steps);
    el('agent-summary').textContent=(p.reuse?'复用原测试':'第 '+p.round+' 轮')+' · '+p.names.length+' 个测试 · '+p.steps.length+
      ' 次模型请求 · '+p.readBytes+' 字节查询结果';
    el('agent-review').scrollIntoView({block:'start'});
    status('请检查测试文件和两侧 POM，确认后执行。');
  }
  function enabled(){
    el('agent-generate').disabled=!view||!el('agent-send').checked||!el('agent-issue').value.trim();
    el('agent-execute').disabled=!plan||!el('agent-approve').checked;
    el('agent-improve').disabled=!run?.next||!el('agent-again').checked;
    el('agent-restore').disabled=!el('agent-history').value;
  }
  for(const field of ['send','approve','again'])el('agent-'+field).onchange=enabled;
  el('agent-issue').oninput=()=>{if(plan)reset(false);enabled();};
  action('agent-preview','正在检查 Maven 模块和变更范围…',async()=>{
    reset();
    showScope(await api('preview',{analysisId:impact().analysisId}));
    await refresh();
    el('agent-issue').focus();
    status('请说明要验证的业务行为，可直接粘贴问题描述。');
  });
  action('agent-restore','正在恢复 Agent 记录…',async()=>{
    const [planId,runId]=el('agent-history').value.split('/');
    if(!planId)return;
    const saved=await api('review',{planId});
    showScope(await api('preview',{analysisId:saved.analysisId}));
    el('agent-issue').value=saved.issue||'';
    show(saved);
    if(runId){
      const record=await api('result',{runId});
      showRun({...record,runId});
      el('agent-result').scrollIntoView({block:'start'});
      status('已恢复 Agent 计划与执行记录。');
    }
    await refresh();
  });
  action('agent-generate','Agent 正在查询源码与调用图并编写 JUnit…',async()=>{
    if(!el('agent-send').checked)throw Error('请确认发送范围');
    reset(false);
    show(await api('draft',{analysisId:view.analysisId,scopeId:view.scopeId,
      issue:el('agent-issue').value.trim(),allowRemote:true,allowSource:true}));
    await refresh();
  });
  action('agent-execute','正在临时副本中运行两侧 Maven 和稳定性复测…',async()=>{
    if(!el('agent-approve').checked)throw Error('尚未审核');
    el('agent-approve').checked=el('agent-again').checked=false;
    el('agent-result').hidden=true;
    showRun(await api('execute',{planId:plan.planId,approvedCode:plan.codeHash,trustBuild:true}));
    await refresh();
    el('agent-result').scrollIntoView({block:'start'});
    status('记录已保存。断言变化需要结合需求判断。');
  });
  action('agent-improve','Agent 正在根据本次反馈生成新文件…',async()=>{
    if(!el('agent-again').checked)throw Error('请确认反馈范围');
    el('agent-again').checked=false;
    show(await api('improve',{planId:plan.planId,runId:run.runId,allowRemote:true,allowSource:true}));
    await refresh();
  });
  el('agent-download').onclick=()=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([plan.code],{type:'text/plain;charset=utf-8'}));
    a.download='AgentRegressionTest.java';
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  };
  return {reset,enabled,refresh};
}
