import { node, group } from './junit-editor.js';

const el=id=>document.getElementById('bj-'+id);
const literal=v=>JSON.stringify(v);
const labels={PASS:'持续通过',REGRESSION:'新增失败',RECOVERED:'已恢复',BOTH_FAIL:'两侧失败',UNSTABLE:'结果波动',INCONCLUSIVE:'无法判定'};
const badge=(text,cls='')=>node('span',text,'bj-tag '+cls);
function metrics(box,pairs) {
  box.replaceChildren(...pairs.map(([name,value])=>group('bj-metric',node('small',name),node('strong',value))));
}
function describeArgs(spec,args) {
  return args.map((v,i)=>spec.fields[i].name+' = '+literal(v)).join('，') || '无入参';
}
function scenario(text,description,detail,cls='') {
  return group('bj-scenario '+cls,node('strong',text),node('p',description),node('small',detail));
}
export function showImpact(data) {
  metrics(el('summary'),[['变更类型',data.changes.length],['影响类型',data.affected.length],['共同公开方法',data.methods.length],['目录推荐',data.existing.length]]);
  const box=el('changes');
  box.replaceChildren();
  for(const change of data.changes) {
    const names=change.methods.map(m=>m.signature+' · '+m.kind);
    box.append(scenario(change.type,names.join('，')||'类型级变更',change.kind));
  }
  box.append(node('p','影响范围 · '+(data.affected.join('、')||'未找到 Java 类型')));
  el('warnings').textContent=data.warnings.join(' · ');
  el('method').replaceChildren(...data.methods.map(m=>new Option(
    (m.direct?'直接变更':m.callsChanged?'调用变更方法':'类型受影响')+' · '+m.type+'#'+m.signature)));
  el('method').disabled=el('bind').disabled=!data.methods.length;
  el('evidence').textContent=JSON.stringify(data,null,2);
  showMatches(data);
}
export function showMatches(data) {
  const entry=data.methods[el('method').selectedIndex];
  const paths=new Set((entry?.reasons??[]).map(i=>[...i.path.map(e=>e.from),i.seed].join(' → ')));
  el('path').replaceChildren(node('p',entry?entry.path+' · 第 '+entry.line+' 行 · '+entry.mode:'未找到两侧共有的公开入口，请检查模块和签名。'),
    ...[...paths].slice(0,6).map(p=>node('p',p,'path')));
  for(const route of entry?.routes??[])el('path').append(node('p',(route.side==='BASE'?'基线':'目标')+
    '静态调用 · '+route.methods.join(' → ')+' · 调用行 '+route.lines.join('、'),'path'));
  const related=data.matches.filter(m=>m.types.includes(entry?.type));
  const tests=data.sourceTests.filter(m=>m.targets.includes(entry?.type));
  const generated=data.generated.filter(g=>g.type===entry?.type&&g.method===entry?.method);
  const available=generated.filter(g=>g.available);
  const box=el('related');
  box.replaceChildren(group('bj-actions',badge('源码测试 '+tests.length),badge('目录关联 '+related.length),badge('同名可复用 '+available.length,'good')));
  if(tests.length||related.length) {
    const listing=node('details');
    listing.append(node('summary','查看匹配的已有测试'));
    for(const m of tests) listing.append(scenario(m.test,'源码引用 · '+m.path+' 第 '+m.line+' 行','静态关联'));
    for(const m of related) listing.append(scenario(m.title,m.id,data.generated.find(g=>g.caseId===m.id)?.warning||'目录推荐'));
    box.append(listing,node('p','关联按类型匹配。请结合实际判据和分支检查是否需要补测。'));
  } else if(entry) box.append(node('p','没有匹配到该类型的测试，可为这个方法生成首组测试。'));
  for(const g of available) box.append(scenario(g.title,'匹配到本次基线 · '+g.count+' 条测试',
    g.confirmedRegression?'上次存在已确认的回归，请核对本次是否已修复。':'复用前请确认输入与原规则仍适用。'));
  el('recommended').replaceChildren(...available.map(g=>new Option(g.title,g.caseId)));
  el('resume').disabled=el('reuse-box').hidden=!available.length;
  el('missing').textContent=entry?['待确认',...entry.missing,'字段域与独立预期'].join(' · '):'';
}

function graphView(box,focus) {
  box.replaceChildren();
  if(!focus)return;
  const [a,b]=focus.versions;
  const describe={KEEP_REAL:'保留真实调用',CHECK_DISPATCH:'核对实际实现',MOCK_CANDIDATE:'循环依赖，可考虑 Mock',INTEGRATE:'按集成顺序准备'};
  const details=node('details');
  details.append(node('summary','查看双版本类集成顺序、路径与依赖建议'));
  box.append(node('h4','变更路径与依赖选择'),
    node('p','集成位次 '+a.position+'/'+a.classes+' → '+b.position+'/'+b.classes+' · 循环依赖组 '+a.cycles+' → '+b.cycles+
    ' · 待集成依赖 '+a.pending+' → '+b.pending));
  for(const [index,v] of focus.versions.entries()) {
    const title=index?'目标':'基线';
    details.append(node('strong',title+' · '+v.entry));
    for(const path of v.paths)details.append(node('p','方法 · '+path.join(' → ')));
    for(const path of v.classPaths)details.append(node('p','类型 · '+path.join(' → ')));
    for(const d of v.dependencies)details.append(node('p',d.from+' → '+d.to+' · 第 '+d.position+' 位 · '+describe[d.action]+(d.pending?' · 依赖尚待集成':'')));
    if(v.omittedGoals||v.omittedRoutes||v.omittedLinks||v.unresolved)details.append(node('small',
      '省略目标 '+v.omittedGoals+'、路径 '+v.omittedRoutes+'、依赖 '+v.omittedLinks+' · 静态解析诊断 '+v.unresolved));
    if(v.conflicts.length)box.append(node('p',title+'路径上的 Mock 可能绕开变更，请核对 '+v.conflicts.join('、'),'bj-warn'));
  }
  const goals=b.goals.length?b.goals:a.goals;
  if(!goals.length)box.append(node('p','只有类型关联或无可定位的变更行。可以运行，但缺少命中证据时不能入库。','bj-warn'));
  else box.append(node('p',(b.goals.length?'目标':'仅基线')+'待验证 · '+goals.map(g=>g.type+'#'+g.signature+
    ' 第 '+g.ranges.map(([x,y])=>x===y-1?x:x+'–'+(y-1)).join('、')+' 行').join('，')));
  box.append(details);
}
export function showPreview(data) {
  const {spec}=data.profile,b=data.branches;
  graphView(el('graph'),data.focus);
  el('code-label').hidden=!data.budget;
  el('billing').textContent=data.author?'允许向 DeepSeek 发送预览内容，格式校验失败时反馈错误，最多两次收费调用':
    data.budget?'允许向 DeepSeek 发送本次数据，一次收费调用':
    '允许发送以上业务概念与字段域给 DeepSeek，最多两次收费调用';
  el('stats').textContent='分支详情 · 搜索 '+b.searched+' 组输入，跳过 '+b.skipped.length+' 项';
  el('branches').textContent=JSON.stringify({binding:data.profile.binding,branches:b},null,2);
  const info=el('branch-summary');
  info.replaceChildren(node('strong','静态分析 · '+b.decisions.length+' 个条件与边界'),
    node('p',b.additions.length?'找到 '+b.additions.length+' 组候选补测输入。实际覆盖以执行结果为准。':'未找到额外静态输入。仍可生成业务场景检查返回值。'));
  for(const item of b.additions.slice(0,4)) info.append(node('p',describeArgs(spec,item.args)));
  if(b.skipped.length)info.append(node('p','部分条件无法静态求值，可展开查看原因。','bj-warn'));
  el('budget').textContent=spec.count+' 条首稿 · '+spec.method+' · '+spec.returns;
  el('disclosure').replaceChildren(node('strong','将发送给 DeepSeek 的内容'),node('p',spec.concept+' · '+spec.count+' 条 · 返回 '+spec.returns));
  for(const f of spec.fields) el('disclosure').append(node('p',f.name+' · '+f.type+' · '+
    (f.values?f.values.map(literal).join('，'):f.type==='boolean'?'true / false':f.min+' 至 '+f.max)));
  el('payload').textContent=JSON.stringify(data.modelPayload,null,2);
  if(data.budget)el('disclosure').append(node('p','含变更源码与依赖 · '+data.payloadBytes+' / '+data.budget+
    ' 字节'+(data.modelPayload.context.truncated?' · 已裁剪，请检查完整发送内容':''),'bj-warn'));
}
export function showReview(p) {
  graphView(el('review-graph'),p.focus);
  if(p.contextHash)el('origin').textContent+=' · 已发送变更上下文 · '+p.budget+' 字节上限';
  const {spec,versions}=p.profile;
  el('rule').replaceChildren(node('strong',spec.type+'#'+spec.method),node('p',versions.map(v=>v.sha.slice(0,10)).join(' → ')),
    node('p','预期依据 · '+spec.requirement),node('code',spec.expected),node('p','测试目标 · '+p.plan.objective));
  if(p.cases.some(c=>c.source==='MODEL')) el('rule').append(node('p',
    'AI 可能误解业务边界。每条预期均按上方独立规则计算，静态分析不保证运行时命中。','bj-warn'));
  for(const v of versions) {
    const b=v.build;
    if(b?.warnings.length) el('rule').append(node('p',v.sha.slice(0,8)+' · '+b.warnings.join('，'),'bj-warn'));
  }
  el('scenarios').replaceChildren(...p.cases.map(c=>scenario(c.name+' · '+(c.source==='MODEL'?'AI 生成':c.source==='BRANCH'?'静态补测':'本地生成'),
    describeArgs(spec,c.args)+'  →  预期 '+literal(c.expected),(c.source==='MODEL'?'AI 风险推测 · ':'选择理由 · ')+c.risk)));
}
export function showDiagnostics(report) {
  const box=el('repair');
  box.replaceChildren();
  for(const [i,f] of (report.feedback??[]).entries())
    box.append(node('p','AI 修复 '+(i+1)+' · '+f.bytes+' 字节 · '+(f.compiled?.every(Boolean)?'双侧通过':'未通过')));
  if(report.stop)box.append(node('p',report.stop,'bj-warn'));
  if(report.repaired) {
    box.append(node('strong','修复后编译通过，请重新审核'));
    for(const a of report.adapters??[]) box.append(node('p','构造方式改为 '+a.type+'.'+a.name+'，参数 '+a.arity+' 个'));
    for(const j of report.recoveredJars??[]) box.append(node('p','补入本机依赖 '+j.gav+' · SHA-256 '+j.sha256));
  }
  for(const [i,side] of report.initial.entries()) {
    const attempts=[...side.attempts,...(report.retry?.[i]?.attempts??[])];
    box.append(node('p',(i?'目标':'基线')+' · '+attempts.map(a=>(a.phase==='LOCKED'?'锁定库':'补齐依赖')+(a.ok?'通过':'失败')).join(' → ')));
    if(!attempts.at(-1).ok) box.append(node('p',attempts.at(-1).diagnostics.split('\n')[0],'bj-fail'));
  }
  el('diagnostic').hidden=false;
  el('diagnostic').open=!report.compiled;
  el('log').textContent=JSON.stringify(report,null,2);
}
const pct=c=>c&&c.covered+c.missed?100*c.covered/(c.covered+c.missed):null;
function coverageRow(side,c) {
  const n=pct(c);
  const row=group('bj-bar',node('small',side));
  if(n!=null) {
    const bar=node('progress');
    bar.max=100;bar.value=n;
    bar.setAttribute('aria-label',side+'分支覆盖率');
    row.append(bar,node('strong',c.covered+'/'+(c.covered+c.missed)+' · '+n.toFixed(1)+'%'));
  } else row.append(node('small',c?'无可计数分支 · '+c.instructions+' 条指令命中':'无对应方法'));
  return row;
}
export function showResults(result,p) {
  const {base,target,outcomes}=result;
  const box=el('results'),summary=group('bj-metrics');
  const count=status=>outcomes.filter(o=>o.status===status).length;
  metrics(summary,[['测试总数',outcomes.length],['新增失败',count('REGRESSION')],['已恢复',count('RECOVERED')],['双版本复测',base.stable&&target.stable?'稳定':'有波动']]);
  box.replaceChildren(summary);
  const verdict=result.changeVerdict;
  if(verdict) {
    box.append(node('h4','本组测试实际触达的变更行'),
      node('p','以'+(verdict.side==='target'?'目标':'基线')+'侧为准 · '+(verdict.verified?'已命中至少一行':'尚未证实命中，不能入库'),
        verdict.verified?'':'bj-warn'));
    const status={HIT:'已命中',PARTIAL:'部分命中',MISS:'未命中',UNKNOWN:'无可判定行',NOT_COMPILED:'未采集到类',NO_PATH:'无可定位变更'};
    for(const [i,side] of [base,target].entries()) {
      const c=side.changes;
      box.append(node('p',(i?'目标':'基线')+' · '+status[c.status]+' · '+c.hit+'/'+c.total+' 个可判定的变更行'));
      for(const row of c.rows)box.append(scenario(row.type+'#'+row.signature,status[row.status]+' · '+row.path,
        row.lines.map(l=>'L'+l.line+(l.covered?' 命中':' 未命中')+(l.covered&&l.missed?'部分指令':'')).join('，')+
        (row.ambiguous?' · 同行多方法等歧义 '+row.ambiguous+' 行':'')+(row.total>row.lines.length?' · 明细仅列前 80 行':''),row.hit?'':'bj-fail'));
    }
    box.append(node('small','按整组首次运行的行指令计数。命中一行不能证明所有条件、各条用例或整条调用链都已执行。'));
  }
  box.append(node('h4','JaCoCo 分支覆盖变化'));
  for(const descriptor of new Set([...base.coverage,...target.coverage].map(c=>c.descriptor))) {
    const [a,b]=[base,target].map(s=>s.coverage.find(c=>c.descriptor===descriptor));
    const diff=pct(a)==null||pct(b)==null?null:pct(b)-pct(a);
    const row=group('bj-unit',node('code',p.profile.spec.method+descriptor),coverageRow('基线',a),coverageRow('目标',b));
    row.append(node('small',diff==null?'分支覆盖率不可比较':(diff>0?'+':'')+diff.toFixed(1)+' 个百分点'+
      (a.covered+a.missed===b.covered+b.missed?'':' · 分支总数发生变化')));
    box.append(row);
  }
  box.append(node('h4','测试结果与失败原因'));
  for(const o of [...outcomes].sort((a,b)=>Number(a.status==='PASS')-Number(b.status==='PASS'))) {
    const c=p.cases.find(c=>c.name===o.name);
    const reason=({PASS:'两个版本均符合预期',RECOVERED:'目标版本已通过。基线失败原因',REGRESSION:'目标版本失败原因',
      UNSTABLE:'两轮执行不一致',INCONCLUSIVE:'执行异常或没有命中目标方法指令',BOTH_FAIL:'两侧均失败，请检查规则与依赖'})[o.status];
    box.append(scenario(o.name+' · '+(labels[o.status]??o.status)+' ('+o.status+')',
      o.before+' → '+o.after+' · '+describeArgs(p.profile.spec,c.args)+' · 预期 '+literal(c.expected),
      [reason,o.detail].filter(Boolean).join(' · '),['PASS','RECOVERED'].includes(o.status)?'':'bj-fail'));
  }
  const eligible=base.stable&&target.stable&&outcomes.length===p.cases.length&&outcomes.every(o=>['PASS','REGRESSION','RECOVERED'].includes(o.status));
  el('verdict').textContent=eligible?'':'存在波动、异常或双侧失败，不能入库。请先核对规则及依赖。';
  if(verdict&&!verdict.verified) {
    el('verdict').textContent='未验证变更代码，建议调整输入或恢复关键依赖的真实调用后重新执行。';
    return false;
  }
  return eligible;
}

// Prefer uncovered static conditions and fill the rest of the local budget
// with distinct boundary combinations. Do not infer expected values here.
export function localCandidate(preview) {
  const {fields,count}=preview.profile.spec;
  const methods=[],seen=new Set();
  function offer(args,risk) {
    const key=JSON.stringify(args);
    if(methods.length>=count||seen.has(key))return;
    seen.add(key);
    methods.push({name:'testScenario'+(methods.length+1),args,risk});
  }
  for(const a of preview.branches.additions) offer(a.args,'静态分析建议 · 条件或相邻边界');
  const domains=fields.map(f=>{
    if(f.values)return [...new Set(f.values)];
    if(f.type==='boolean')return [false,true];
    const d=new Set([f.min,f.max,Math.floor((f.min+f.max)/2)]);
    for(let i=f.min;i<=f.max&&d.size<count;i++)d.add(i);
    return [...d];
  });
  const limit=domains.reduce((n,d)=>n*d.length,1);
  for (let i=0;i<limit&&methods.length<count;i++) {
    let j=i;
    offer(domains.map(d=>{const v=d[j%d.length];j=Math.floor(j/d.length);return v;}),'字段枚举与范围组合');
  }
  if(methods.length!==count)throw Error('不同输入不足，请降低生成条数或扩大输入范围');
  return JSON.stringify({objective:'检查业务条件和输入边界',methods});
}
