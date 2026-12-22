// Render untrusted model text and Maven messages as text only.
export function agentPanel({el,action,request,status,impact}){
  let view,plan,run;
  const api=(op,input)=>request('agent/'+op,input);
  const pretty=value=>JSON.stringify(value,null,2);
  function reset(scope=true){
    plan=run=undefined;
    if(scope){
      view=undefined;
      el('agent-input').hidden=true;
      el('agent-issue').value='';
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
    el('agent-summary').textContent='第 '+p.round+' 轮 · '+p.names.length+' 个测试 · '+p.steps.length+
      ' 次模型请求 · '+p.readBytes+' 字节查询结果';
    el('agent-review').scrollIntoView({block:'start'});
    status('请检查测试文件和两侧 POM，确认后执行。');
  }
  function enabled(){
    el('agent-generate').disabled=!view||!el('agent-send').checked||!el('agent-issue').value.trim();
    el('agent-execute').disabled=!plan||!el('agent-approve').checked;
    el('agent-improve').disabled=!run?.next||!el('agent-again').checked;
  }
  for(const field of ['send','approve','again'])el('agent-'+field).onchange=enabled;
  el('agent-issue').oninput=()=>{if(plan)reset(false);enabled();};
  action('agent-preview','正在检查 Maven 模块和变更范围…',async()=>{
    reset();
    view=await api('preview',{analysisId:impact().analysisId});
    el('agent-scope').textContent=[view.projectId,view.base.slice(0,9)+' → '+view.target.slice(0,9),
      view.sourceRoot,view.framework.join(' / ')].join(' · ');
    el('agent-input').hidden=false;
    el('agent-details').textContent=pretty(view);
    el('agent-issue').focus();
    status('请说明要验证的业务行为，可直接粘贴问题描述。');
  });
  action('agent-generate','Agent 正在查询源码与调用图并编写 JUnit…',async()=>{
    if(!el('agent-send').checked)throw Error('请确认发送范围');
    reset(false);
    show(await api('draft',{analysisId:view.analysisId,scopeId:view.scopeId,
      issue:el('agent-issue').value.trim(),allowRemote:true,allowSource:true}));
  });
  action('agent-execute','正在临时副本中运行两侧 Maven 和稳定性复测…',async()=>{
    if(!el('agent-approve').checked)throw Error('尚未审核');
    el('agent-approve').checked=el('agent-again').checked=false;
    el('agent-result').hidden=true;
    run=await api('execute',{planId:plan.planId,approvedCode:plan.codeHash,trustBuild:true});
    const {base,target,coverage:c,outcomes}=run.result;
    el('agent-result').hidden=false;
    el('agent-coverage').textContent='双版本变更行 '+c.hit+'/'+c.total+' · 分支 '+c.covered+'/'+c.branches+
      ' · 未判定 '+c.unknown+(run.delta?' · 比上轮多 '+run.delta.lines+' 行、'+run.delta.branches+' 个分支':'');
    const lines=[base,target].map((v,i)=>(i?'目标':'基线')+' · '+(v.error||v.coverageError||(v.stable?'两次结果一致':'结果不稳定')));
    for(const o of outcomes)lines.push(o.test+' · '+(o.before??'未知')+' → '+(o.after??'未知')+' · '+o.status+' '+(o.detail??''));
    if(run.stop)lines.push(run.stop);
    el('agent-report').textContent=lines.join('\n');
    el('agent-misses').textContent=pretty(c.gaps);
    el('agent-next').hidden=!run.next;
    el('agent-improve').textContent=run.next==='REPAIR'?'按编译诊断修复':'按未覆盖分支追加测试';
    el('agent-result').scrollIntoView({block:'start'});
    status('记录已保存。断言变化需要结合需求判断。');
  });
  action('agent-improve','Agent 正在根据本次反馈生成新文件…',async()=>{
    if(!el('agent-again').checked)throw Error('请确认反馈范围');
    el('agent-again').checked=false;
    show(await api('improve',{planId:plan.planId,runId:run.runId,allowRemote:true,allowSource:true}));
  });
  el('agent-download').onclick=()=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([plan.code],{type:'text/plain;charset=utf-8'}));
    a.download='AgentRegressionTest.java';
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  };
  return {reset,enabled};
}
