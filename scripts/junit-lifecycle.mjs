import { join, resolve } from 'node:path';
import { readdirSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { PlanStore } from './plans.mjs';
import { appendCases, readCatalog, projectKey } from './catalog.mjs';
import { agentRecommendations } from './agent-catalog.mjs';
import { fingerprint } from './plan-format.mjs';
import { root, generatedArchive, java, run } from './runtime.mjs';
import { libraryHash } from './junit-libraries.mjs';
import { buildGraph, pathsFor, methodPath } from './change-context.mjs';
import { changeVerdict } from './change-coverage.mjs';

const digest = obj => fingerprint(JSON.stringify(obj));
export const businessStore = kind => new PlanStore(join(generatedArchive(), 'business-junit-' + kind));
const analysisStore = () => new PlanStore(join(root, '.local/analyses'));
const scalar = new Set(['int', 'long', 'String', 'boolean']);

export function productionEntries(repo, sha, module, types) {
  if (!types.length) return { entries: [], factories: [], warnings: [] };
  return JSON.parse(run(java, ['-cp', join(root, 'target/version-regression.jar'), 'edu.graduation.regression.RegressionEntries'],
    { input: JSON.stringify({ repo, sha, module, types }), maxBuffer: 16777216, stdio: 'pipe' }));
}
function template(entry, module, shapes, graph) {
  const missing = [], fields = [], beans = [], mocks = [];
  const types = new Set();
  function value(param, depth = 0) {
    const { name, type, qualified = type } = param;
    if (!scalar.has(type)) {
      const info = shapes.get(qualified);
      const obj = { type:qualified, create:[], set:[] };
      missing.push(name + ' 的对象构造与字段绑定');
      if (!info || types.has(qualified) || depth >= 3) return obj;
      types.add(qualified);
      if (info.constructor.length) {
        obj.create = info.constructor.slice(0,8).map(f => value(f,depth+1));
        obj.properties = info.constructor.slice(0,8).map(f => f.name);
      } else {
        const unique = info.setters.filter(f=>info.setters.filter(g=>g.name===f.name).length===1);
        obj.set = unique.slice(0,8).map(f=>({property:f.name,value:value(f,depth+1)}));
      }
      types.delete(qualified);
      return obj;
    }
    let key = name;
    for (let n = 2; fields.some(f=>f.name===key); n++) key = name + n;
    if (type === 'String') missing.push(key + ' 的有效字符串枚举');
    fields.push({name:key,type,...(type==='String'?{values:[]}:type==='boolean'?{}:{min:0,max:100})});
    return key;
  }
  const args = entry.fields.map(f => value(f));
  const spec = { ...(module && {module}), type:entry.type, method:entry.method, mode:entry.mode, fields, args,
    returns:entry.returns, concept:'', requirement:'', expected:'' };
  if (!scalar.has(entry.returns)) {
    const resultType=entry.resultType ?? entry.returns;
    const choices=shapes.get(resultType)?.accessors.filter(a=>scalar.has(a.type)) ?? [];
    spec.result={type:resultType,accessor:choices.length===1?choices[0].name:''};
    spec.returns=choices.length===1?choices[0].type:'String';
    missing.push('确认返回值属性与类型' + (choices.length ? '（可选 ' + choices.map(c=>c.name).join('、') + '）':''));
  }
  for (const type of entry.dependencies) {
    const candidates=graph.versions.map(v=>[...new Set(v.dispatch.filter(([from,receiver])=>
      from===entry.type&&receiver===type).map(x=>x[2]))]);
    const impl=candidates[1][0];
    const onPath=graph.versions.some(v=>pathsFor(v,entry.type,entry.signature).some(p=>
      p.calls.some(c=>c.kind==='INTERFACE_DISPATCH'&&c.to.type===impl)));
    if(onPath&&impl&&candidates.every(list=>list.length===1&&list[0]===impl)&&shapes.has(impl)) {
      beans.push(impl);
      missing.push(type+' 位于变更路径，已选两侧唯一候选实现 '+impl+'，请核对实际装配');
    } else if (shapes.get(type)?.contract) mocks.push({type,stubs:[]});
    else beans.push(type);
  }
  const rank=graph.versions[1].rank;
  beans.sort((a,b)=>rank.indexOf(a)-rank.indexOf(b));
  if (beans.length) spec.beans=beans;
  if (mocks.length) spec.mocks=mocks;
  if (entry.dependencies.length) missing.push('确认注入的实现类或替身');
  spec.count=Math.min(6,fields.reduce((n,f)=>n*(f.type==='boolean'?2:101),1));
  return { missing, spec };
}

function shapeHints(repo, sha, module, after) {
  const shapes = new Map((after.shapes ?? []).map(s=>[s.type,s]));
  const seen = new Set(shapes.keys());
  let names=after.entries.flatMap(e=>[...e.fields.map(f=>f.qualified),e.resultType,...e.dependencies]);
  for (let i=0;i<3;i++) {
    const requested = [...new Set(names)].filter(n=>n && /^[\w.]+\.[A-Z]\w*$/.test(n) && !seen.has(n)).slice(0,80);
    if (!requested.length) break;
    requested.forEach(t=>seen.add(t));
    const extra=productionEntries(repo,sha,module,requested).shapes ?? [];
    extra.forEach(s=>shapes.set(s.type,s));
    names=extra.flatMap(s=>[...s.constructor,...s.setters].map(f=>f.qualified));
  }
  return shapes;
}

function evidence(plan, runId) {
  const record = businessStore('runs').read(runId);
  const r = record.result;
  if (record.approvedPlan !== plan.planId || r.codeHash !== plan.codeHash || plan.libraryHash !== libraryHash ||
      r.libraryHash !== libraryHash || fingerprint(plan.code) !== plan.codeHash || r.outcomes.length !== plan.cases.length)
    throw Error('执行计划或依赖摘要不匹配');
  const sides = [r.base, r.target];
  if(plan.focus) {
    const verdict=changeVerdict(plan,r);
    if(!verdict.verified||!isDeepStrictEqual(verdict,r.changeVerdict))
      throw Error('未证实变更行命中，不能将本次结果作为变更回归证据入库');
  }
  for (const [index, side] of sides.entries()) {
    if (!side.stable || side.sha !== plan.profile.versions[index].sha || side.rounds.length !== 2 ||
        !isDeepStrictEqual(side.rounds[0].rows, side.rounds[1].rows) ||
        side.rounds[0].testSetHash !== side.rounds[1].testSetHash ||
        !side.coverage.some(c => c.instructions > 0) || side.rounds[0].started !== plan.cases.length)
      throw Error('双版本复测或实际覆盖证据不足');
  }
  const statuses = plan.cases.map(c => {
    const [a,b] = sides.map(s => s.rounds[0].rows.find(row => row.test === 'GeneratedRegressionTest#' + c.name + '()')?.status);
    if (![a,b].every(x => ['PASS','FAIL'].includes(x)) || (a === 'FAIL' && b === 'FAIL')) throw Error('存在异常、缺失或双侧失败');
    return a === b ? 'PASS' : a === 'PASS' ? 'REGRESSION' : 'RECOVERED';
  });
  if (!isDeepStrictEqual(r.outcomes.map(o => [o.name,o.status]), plan.cases.map((c,i) => [c.name,statuses[i]])))
    throw Error('方法判定与原始记录不符');
  return { statuses, coverage: r.target.coverage };
}

function identity(plan) {
  const { count, concept, requirement, ...spec } = plan.profile.spec;
  const keys = plan.cases.map(c => digest([spec, c.args, c.expected])).sort();
  return { key: digest(keys), keys };
}

export async function publishSuite(project, plan, data) {
  if (project.id !== plan.projectId || data.approvedPlan !== plan.planId) throw Error('入库审核摘要不匹配');
  const { statuses, coverage } = evidence(plan, data.runId);
  if (statuses.includes('REGRESSION') && !data.confirmRegression)
    throw Error('目标存在回归，请核对独立判据并明确确认保留失败用例');
  const current = await readCatalog(project);
  const links = businessStore('bindings');
  const { key, keys } = identity(plan);
  const { type, method, module = '' } = plan.profile.spec;
  const entry = { project: projectKey(project), projectId: project.id, module, type, method,
    originPlan: plan.planId, runId: data.runId, key, keys, codeHash: plan.codeHash, coverage,
    target: plan.profile.versions[1].sha, confirmedRegression: statuses.includes('REGRESSION') };
  const existing = current.catalog.cases.filter(row => /^JG-[a-f0-9]{64}$/.test(row.id));
  for (const row of existing) {
    const prior = links.read(row.id.slice(3));
    if (prior.project !== entry.project) throw Error('目录中出现其他项目的来源');
    if (prior.key === key) {
      if (row.revision !== 1) throw Error('生成用例已被人工修订');
      if (isContinuation(prior, data, links)) return { caseId: row.id, version: current.version, duplicate: true };
      if (current.token !== data.catalogToken) throw Error('目录版本已变化，请重新载入');
      // Store a new immutable continuation, without inflating the case count.
      if (!plan.reuse || !isContinuation(prior, plan.reuse, links))
        throw Error('已有相同规则与输入的用例，请从目录复用');
      links.save({ ...entry, previous: plan.reuse, root: prior.planId });
      return { caseId: row.id, version: current.version, continued: true };
    }
    if (prior.keys.some(k => keys.includes(k))) throw Error('与已入库测试输入及判据重叠，请复用或剔除重复输入');
  }
  if (current.token !== data.catalogToken) throw Error('目录版本已变化，请重新载入');
  const { planId: ref } = links.save(entry);
  const types = new Set([type]);
  function include(object) {
    if (typeof object === 'string') return;
    if (object.type?.includes('.')) types.add(object.type);
    for (const value of object.create ?? []) include(value);
    for (const item of object.set ?? []) include(item.value);
  }
  for (const bean of plan.profile.spec.beans) {
    if (typeof bean === 'string') types.add(bean);
    else include(bean);
  }
  for (const arg of plan.profile.spec.args) include(arg);
  for (const mock of plan.profile.spec.mocks ?? []) types.add(mock.type);
  if (plan.profile.spec.receiver) include(plan.profile.spec.receiver);
  const row = { id: 'JG-' + ref, title: ('JUnit · ' + type + '.' + method + ' · ' + plan.cases.length + ' 条 · ' +
    plan.profile.spec.requirement).slice(0,300), revision: 1, types: [...types].sort() };
  const saved = await appendCases(project, current.token, [row]);
  return { caseId: row.id, version: saved.version, duplicate: false, statuses };
}

function isContinuation(prior, previous, links) {
  if (previous.planId === prior.originPlan && previous.runId === prior.runId) return true;
  return continuations(prior, links).some(c => c.originPlan === previous.planId && c.runId === previous.runId);
}
function continuations(prior, links) {
  const rows = [];
  for (const file of readdirSync(links.directory).filter(x => /^[a-f0-9]{64}\.json$/.test(x))) {
    const c = links.read(file.slice(0,-5));
    if (c.root === prior.planId && c.key === prior.key && c.project === prior.project) rows.push(c);
  }
  return rows;
}

// Generated rows deliberately carry no fictitious junit binding: the .java
// lives in the reviewed archive, not in the project's src/test tree.
export function recommendations(project, analysis, catalog) {
  const rows = agentRecommendations(project, analysis, catalog);
  for (const rec of analysis.recommendations) {
    if (!/^JG-[a-f0-9]{64}$/.test(rec.caseId)) continue;
    const item = { caseId: rec.caseId, title: rec.title, reasons: rec.reasons, methodPaths: rec.methodPaths };
    try {
      const links = businessStore('bindings');
      const first = links.read(rec.caseId.slice(3));
      const row = catalog.cases.find(c => c.id === rec.caseId);
      if (first.project !== projectKey(project) || first.module !== (analysis.module || '') || row?.revision !== 1)
        throw Error('目录修订、模块或项目身份变化');
      const link = [first, ...continuations(first, links)].find(l => l.target === analysis.baseSha);
      if (!link) throw Error('没有与本次基线一致的已确认执行，需要重新核对');
      const plan = businessStore('plans').read(link.originPlan);
      evidence(plan, link.runId);
      if (plan.codeHash !== link.codeHash || plan.profile.versions[1].sha !== analysis.baseSha) throw Error('基线证据已变化');
      rows.push({ ...item, available: true, planId: link.originPlan, runId: link.runId, coverage: link.coverage,
        method: link.method, type: link.type, count: link.keys.length, confirmedRegression: link.confirmedRegression });
    } catch (e) { rows.push({ ...item, available: false, warning: e.message }); }
  }
  return rows;
}

export async function suggestions(projects, analysisId) {
  const { analysis, catalog } = analysisStore().read(analysisId);
  const project = projects.find(p => p.id === analysis.projectId);
  if (!project) throw Error('原项目已取消登记');
  const module = analysis.module || '';
  const repo = resolve(root, project.repo);
  const graph=buildGraph(repo,analysis,analysisId);
  const affected = [...new Set([...analysis.changes.map(c => c.type),
    ...graph.versions[1].methods.map(r=>r.caller.type),...graph.versions[0].methods.map(r=>r.caller.type),
    ...analysis.impacts.map(i => i.affectedType)])];
  const [before, after] = [analysis.baseSha, analysis.targetSha].map(sha => productionEntries(repo, sha, module, affected.slice(0,120)));
  const changes = analysis.changes;
  const shapes=shapeHints(repo,analysis.targetSha,module,after);
  const methods = [];
  const warnings = [...before.warnings, ...after.warnings];
  for(const v of graph.versions) {
    if(v.omitted) warnings.push(v.side+' 方法路径截断 '+v.omitted+' 条');
    if(v.unresolved) warnings.push(v.side+' 有 '+v.unresolved+' 条解析诊断，静态路径可能不完整');
  }
  if (affected.length > 120) warnings.push('仅列出前 120 个影响类型');
  for (const entry of after.entries) {
    const match = before.entries.find(m => m.type === entry.type && m.signature === entry.signature &&
      m.returns === entry.returns && m.mode === entry.mode);
    if (!match) { warnings.push(entry.type + '#' + entry.signature + ' 在两侧没有共同签名'); continue; }
    const changed = changes.find(c => c.type === entry.type)?.methods ?? [];
    const direct = changed.some(m => m.signature.replaceAll(' ','') === entry.signature.replaceAll(' ',''));
    const routes=graph.versions.flatMap(v=>pathsFor(v,entry.type,entry.signature).slice(0,3)
      .map(r=>({side:v.side,methods:methodPath(r),lines:r.calls.map(c=>c.line)})));
    const callsChanged = routes.length>0;
    const reasons = analysis.impacts.filter(i => i.affectedType === entry.type);
    const related = analysis.recommendations.filter(r => r.reasons.some(i => i.affectedType === entry.type)).map(r => r.caseId);
    methods.push({ ...entry, direct, callsChanged, routes, reasons, related, ...template(entry,module,shapes,graph) });
  }
  methods.sort((a,b) => Number(b.direct) - Number(a.direct) || Number(b.callsChanged) - Number(a.callsChanged) || a.related.length - b.related.length);
  if (methods.length > 200) warnings.push('仅展示前 200 个候选方法');
  methods.splice(200);
  const current = await readCatalog(project);
  const stale = !isDeepStrictEqual(current.catalog,catalog);
  if (stale) warnings.push('用例目录已变化，请重新分析后复用');
  const types=new Set(affected);
  const sourceTests=(analysis.targetTests?.methods ?? []).flatMap(t=>{
    const targets=[...new Set((t.targets ?? []).map(r=>r.type).filter(type=>types.has(type)))];
    return targets.length ? [{test:t.test, path:t.path, line:t.line, targets}] : [];
  });
  if (sourceTests.length>500) warnings.push('仅列出前 500 条相关源码测试');
  const matches=analysis.recommendations.map(r=>({id:r.caseId,title:r.title,
    types:[...new Set(r.reasons.map(i=>i.affectedType))]}));
  return { analysisId, graphId:graph.planId, projectId: project.id, base: analysis.baseSha, target: analysis.targetSha, module, methods, warnings,
    changes, matches, sourceTests:sourceTests.slice(0,500), affected:[...types],
    generated: stale ? [] : recommendations(project, analysis, catalog), existing: analysis.recommendations.map(r => r.caseId) };
}
