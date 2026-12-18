import { join } from 'node:path';
import { PlanStore } from './plans.mjs';
import { root, run, java, git } from './runtime.mjs';
import { integrationOrder } from './integration-order.mjs';

const graphs = () => new PlanStore(join(root, '.local/junit-graphs'));
const bytes = obj => Buffer.byteLength(JSON.stringify(obj));
const label = id => id.type + '#' + id.signature;
const sides = ['BASE','TARGET'];
const byDistance = (a,b) => a.calls.length-b.calls.length || label(a.changed).localeCompare(label(b.changed));

export function buildGraph(repo, analysis, analysisId) {
  const raw = JSON.parse(run(java,['-cp',join(root,'target/version-regression.jar'),'edu.graduation.regression.ChangeGraph'],{
    input:JSON.stringify({repo,module:analysis.module||'',base:analysis.baseSha,target:analysis.targetSha,
      depth:analysis.maxDepth,changes:analysis.changes}),maxBuffer:128*1024*1024,timeout:240000,stdio:'pipe'
  }));
  const versions=raw.map(({types,edges,methods,unresolved,omitted},i)=>{
    const order=integrationOrder({sha:i?analysis.targetSha:analysis.baseSha,types,edges});
    const rank=order.groups.flatMap(g=>g.order);
    return {side:sides[i],rank,cycles:order.cycles,unresolved,omitted,methods:methods.sort(byDistance),
      dispatch:edges.filter(e=>e.kind==='INTERFACE_DISPATCH').map(e=>[e.from,e.receiver,e.to]),
      pending:order.pending.map(({from,to})=>[from,to]),links:order.links.map(({from,to,kind})=>[from,to,kind])};
  });
  return graphs().save({analysisId,versions});
}

export function readGraph(graphId, analysisId) {
  const graph=graphs().read(graphId);
  if(graph.analysisId!==analysisId) throw Error('调用图与版本分析不匹配，请重新分析');
  return graph;
}

export function pathsFor(v,type,signature) {
  return v.methods.filter(m=>m.caller.type===type && m.caller.signature===signature);
}

export function methodPath(route) {
  return [label(route.caller),...route.calls.map(c=>label(c.to))];
}

// Only use concrete method routes as method evidence. A type link can guide
// inspection but does not prove a call to any particular overload.
function focusSide(analysis, v, profile, entry) {
  const {type,mocks=[]}=profile.spec;
  const old=v.side==='BASE', loc=old?'before':'after';
  const paths=pathsFor(v,type,entry.signature);
  const direct={type,signature:entry.signature};
  const protectedTypes=new Set([type,...paths.flatMap(p=>p.calls.map(c=>c.to.type))]);
  const related=analysis.impacts.filter(a=>a.side===v.side&&a.affectedType===type);
  const inferred=new Set(related.flatMap(r=>r.path.flatMap(e=>[e.to,e.receiver].filter(Boolean))));
  for(const [from,receiver,to] of v.dispatch)
    if(protectedTypes.has(from)&&protectedTypes.has(to))inferred.add(receiver);
  const keys=new Set([label(direct),...paths.map(p=>label(p.changed))]);
  const goals=[];
  for(const change of analysis.changes) {
    for(const m of change.methods) {
      const at=m[loc];
      if(!at||!keys.has(label({type:change.type,signature:m.signature})))continue;
      const file=analysis.files.find(f=>(old?f.oldPath:f.newPath)===at.path);
      const ranges=[];
      for(const edit of file?.edits??[]) {
        const start=Math.max(at.startLine,old?edit.oldStart:edit.newStart);
        const end=Math.min(at.endLine+1,old?edit.oldEndExclusive:edit.newEndExclusive);
        if(start<end)ranges.push([start,end]);
      }
      if(ranges.length) goals.push({type:change.type,signature:m.signature,...at,ranges});
    }
  }
  goals.sort((a,b)=>Number(label(b)===label(direct))-Number(label(a)===label(direct))||label(a).localeCompare(label(b)));
  const dependencies=v.links.filter(([from])=>protectedTypes.has(from)).map(([from,to,kind])=>{
    const pending=v.pending.some(([x,y])=>x===from&&y===to);
    const action=protectedTypes.has(to)?'KEEP_REAL':inferred.has(to)?'CHECK_DISPATCH':pending?'MOCK_CANDIDATE':'INTEGRATE';
    return {from,to,kind,position:v.rank.indexOf(to)+1,pending,action};
  }).sort((a,b)=>Number(b.action==='KEEP_REAL')-Number(a.action==='KEEP_REAL')||Number(b.pending)-Number(a.pending)||a.position-b.position);
  const conflicts=mocks.filter(m=>protectedTypes.has(m.type)||inferred.has(m.type)).map(m=>m.type);
  const classPaths=related.filter(r=>r.distance).slice(0,4).map(r=>[type,...r.path.map(e=>e.to)]);
  return {side:v.side,entry:label(direct),entryRange:[entry.startLine,entry.endLine],paths:paths.slice(0,6).map(methodPath),
    classPaths,position:v.rank.indexOf(type)+1,classes:v.rank.length,cycles:v.cycles,pending:v.pending.length,
    dependencies:dependencies.slice(0,16),conflicts,unresolved:v.unresolved,
    goals:goals.slice(0,12),omittedGoals:Math.max(0,goals.length-12),
    omittedRoutes:v.omitted+Math.max(0,paths.length-6),omittedLinks:Math.max(0,dependencies.length-16)};
}

export function focusGraph(pair, analysis, graph) {
  const versions=graph.versions.map((v,i)=>focusSide(analysis,v,pair.profile,pair.entries[i]));
  return {graphId:graph.planId,versions};
}

// Limit the *serialized* body, including escaping and non-ASCII identifiers.
// Excerpts come only from changed production lines and the selected method.
export function graphPayload(pair, basic, focus, budget) {
  const {repo,profile}=pair;
  const context={entry:focus.versions[1].entry,bindings:profile.binding.bindings,
    mockTypes:(profile.spec.mocks??[]).map(m=>m.type),versions:[],excerpts:[],truncated:false};
  const payload={...basic,context};
  const append=(list,value)=>{
    list.push(value);
    if(bytes(payload)<=budget)return true;
    list.pop();
    context.truncated=true;
    return false;
  };
  for(const v of focus.versions) {
    context.versions.push({side:v.side,entryRank:v.position,classCount:v.classes,cycles:v.cycles,
      pending:v.pending,paths:v.paths.slice(0,2),typePaths:v.classPaths.slice(0,1),dependencies:[],mockConflicts:v.conflicts,
      changes:v.goals.slice(0,3).map(g=>({method:label(g),ranges:g.ranges.slice(0,3)}))});
    if(v.omittedGoals||v.omittedRoutes||v.omittedLinks||v.paths.length>2||v.classPaths.length>1||
        v.goals.length>3||v.goals.some(g=>g.ranges.length>3))context.truncated=true;
  }
  if(bytes(payload)>budget) throw Error('字段或调用路径超出预算，请精简输入域或提高预算');
  const cache=new Map();
  function excerpt(i,path,method,first,last) {
    if(!path.startsWith(profile.sourceRoot)||!path.endsWith('.java'))throw Error('上下文仅允许生产源码');
    const key=profile.versions[i].sha+':'+path;
    if(!cache.has(key))cache.set(key,git(repo,'--no-replace-objects','cat-file','blob',key).split(/\r?\n/));
    const lines=cache.get(key).slice(first-1,last);
    const source=lines.join('\n');
    if(/(?:-----BEGIN [A-Z ]*PRIVATE KEY|(?:password|secret|api[_-]?key|access[_-]?token)\s*=\s*["']|sk-[a-zA-Z0-9_-]{20,}|gh[pousr]_[a-zA-Z0-9]{30,})/i.test(source))
      throw Error('片段可能包含敏感信息，请关闭源码上下文后使用基础模式');
    return append(context.excerpts,{side:sides[i],method,first,source});
  }
  // Prioritize both sides of the first changed range over supporting material.
  for(const i of [1,0]) {
    const g=focus.versions[i].goals[0];
    if(!g) continue;
    const [start,end]=g.ranges[0];
    if(!excerpt(i,g.path,label(g),Math.max(g.startLine,start-2),Math.min(g.endLine,start+5,end+1)) &&
       !excerpt(i,g.path,label(g),start,start))throw Error('变更行超出上下文预算，请提高预算或关闭源码上下文');
    if(end>start+6||g.ranges.length>1||focus.versions[i].goals.length>1)context.truncated=true;
  }
  for(const i of [1,0]) {
    const v=focus.versions[i];
    for(const dep of v.dependencies.slice(0,6))
      if(!append(context.versions[i].dependencies,dep))break;
    if(v.dependencies.length>6)context.truncated=true;
  }
  const target=focus.versions[1];
  const [start,end]=target.entryRange;
  if(!context.excerpts.some(e=>e.side==='TARGET'&&e.method===target.entry&&e.first===start&&e.source.split('\n').length===end-start+1)) {
    if(end-start>35)context.truncated=true;
    excerpt(1,profile.path,target.entry,start,Math.min(end,start+35));
  }
  return payload;
}
