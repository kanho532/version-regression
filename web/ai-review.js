import { agentLibrary } from './java-agent.js';

const el = id => document.getElementById('ar-' + id);
const pretty = value => JSON.stringify(value, null, 2);
const statusLabel = { REGRESSION: '新增回归', RECOVERED: '失败转通过', PASS: '双侧通过', BOTH_FAIL: '双侧失败', INCONCLUSIVE: '无法判定' };
const statusTone = { REGRESSION: 'fail', RECOVERED: 'good', PASS: 'good', BOTH_FAIL: 'warn', INCONCLUSIVE: 'muted' };
const demoPrompt = '检查结算服务 BillingFacade.checkoutPayableCents 的边界逻辑：1) 满3件折后金额应四舍五入(HALF_UP)精确到分；2) 折后叠加大额优惠券时，最终实付金额不得低于原价的50%(向上取整)。请针对这两项边界行为编写回归测试。';

let busy = false;
let analysisId = '';
let view;
let plan;
let run;
const library = agentLibrary({el, api: (op, data) => api('/api/business-junit/agent/' + op, data),
  task: runTask, status: setStatus, state: () => ({view, plan, run}),
  restore: async p => { el('issue').value = p.issue; showPlan(p); await refreshHistory(); }});

function mk(tag, text, cls) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function setStatus(text, isError = false) {
  el('status').textContent = text;
  el('status').dataset.error = String(isError);
}

async function api(path, body) {
  const res = await fetch(path, body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  } : undefined);
  const data = await res.json();
  if (!res.ok) throw Error(data.error || '操作未完成');
  return data;
}

function syncControls() {
  const sameRev = !el('base').value || !el('target').value || el('base').value === el('target').value;
  el('scan').disabled = !el('project').value || sameRev;
  el('generate').disabled = !view || !el('send').checked || !el('issue').value.trim();
  el('execute').disabled = !plan || !el('approve').checked;
  el('improve').disabled = !run?.next || !el('again').checked;
  el('restore').disabled = !el('history').value;
  el('fill-demo').hidden = el('project').value !== 'defense-billing';
}

async function runTask(message, fn) {
  if (busy) return;
  busy = true;
  el('fieldset').disabled = true;
  el('root').setAttribute('aria-busy', 'true');
  setStatus(message);
  try {
    await fn();
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    busy = false;
    el('fieldset').disabled = false;
    el('root').removeAttribute('aria-busy');
    syncControls();
  }
}

function resetStages(clearScope = true) {
  plan = run = undefined;
  if (clearScope) {
    view = undefined;
    analysisId = '';
    el('scope-card').hidden = true;
    el('history-box').hidden = true;
  }
  el('review-card').hidden = true;
  el('result-card').hidden = true;
  for (const id of ['send', 'approve', 'again']) el(id).checked = false;
}

function showScope(v) {
  view = v;
  library.scope(v);
  el('scope-card').hidden = false;
  el('scope-bar').textContent = [
    v.projectId,
    v.base.slice(0, 9) + ' → ' + v.target.slice(0, 9),
    v.sourceRoot,
    v.framework.join(' / ')
  ].join(' · ');
  const chips = [];
  const seen = new Set();
  for (const side of ['target', 'base']) {
    for (const g of v.changes?.[side] ?? []) {
      const label = g.type + '#' + g.method;
      if (seen.has(label)) continue;
      seen.add(label);
      chips.push(mk('span', label, 'review-chip'));
    }
  }
  if (!chips.length) chips.push(mk('span', '未检测到方法级代码变更（可能为字段或配置修改）', 'review-chip muted'));
  el('change-list').replaceChildren(...chips);
  el('details').textContent = pretty(v);
}

function showPlan(p) {
  resetStages(false);
  plan = p;
  el('review-card').hidden = false;
  el('summary').textContent = (p.reuse ? '复用原测试' : '第 ' + p.round + ' 轮') + ' · ' + p.names.length + ' 条测试 · ' +
    p.steps.length + ' 次模型请求 · 累计拉取 ' + p.readBytes + ' 字节源码';
  el('reason').textContent = p.reason;
  el('calls').textContent = pretty(p.steps);
  el('java').textContent = p.code;
  el('review-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  setStatus('AI 已生成完整测试文件，请审阅源码与断言依据后授权执行。');
}

function showRun(record) {
  run = record;
  library.result(record);
  const { base, target, coverage: c, outcomes } = run.result;
  el('result-card').hidden = false;
  el('coverage').textContent = '双版本变更行 ' + c.hit + '/' + c.total + ' · 分支 ' + c.covered + '/' + c.branches +
    ' · 未判定 ' + c.unknown + (run.delta ? ' · 较上轮新增 ' + run.delta.lines + ' 行 / ' + run.delta.branches + ' 个分支' : '');

  const items = [];
  const cov = mk('div', null, 'ai-cov-card');
  const linePct = c.total ? Math.round(100 * c.hit / c.total) : 100;
  const brPct = c.branches ? Math.round(100 * c.covered / c.branches) : 100;
  const b1 = mk('div', null, 'bj-bar');
  const p1 = document.createElement('progress');
  p1.max = Math.max(1, c.total);
  p1.value = c.hit;
  b1.append(mk('span', '变更行 ' + c.hit + '/' + c.total + (c.total ? ' (' + linePct + '%)' : '')), p1);
  const b2 = mk('div', null, 'bj-bar');
  const p2 = document.createElement('progress');
  p2.max = Math.max(1, c.branches);
  p2.value = c.covered;
  b2.append(mk('span', '变更分支 ' + c.covered + '/' + c.branches + (c.branches ? ' (' + brPct + '%)' : '')), p2);
  cov.append(b1, b2);
  items.push(cov);

  for (const o of outcomes) {
    const tone = statusTone[o.status] || 'muted';
    const card = mk('div', null, 'ai-outcome-item tone-' + tone);
    const head = mk('div', null, 'ai-outcome-head');
    head.append(
      mk('code', o.test.split('#').at(-1)),
      mk('span', statusLabel[o.status] || o.status, 'ai-badge tone-' + tone)
    );
    card.append(head, mk('div', '基线 ' + (o.before ?? '未知') + ' → 目标 ' + (o.after ?? '未知'), 'ai-outcome-meta'));
    if (o.detail) card.append(mk('small', o.detail));
    items.push(card);
  }
  el('cards').replaceChildren(...items);

  const lines = [base, target].map((v, i) => (i ? '目标' : '基线') + ' · ' + (v.error || v.coverageError || (v.stable ? '两次独立运行一致' : '结果不稳定')));
  for (const o of outcomes) lines.push(o.test + ' · ' + (o.before ?? '未知') + ' → ' + (o.after ?? '未知') + ' · ' + o.status + ' ' + (o.detail ?? ''));
  if (run.stop) lines.push(run.stop);
  el('report').textContent = lines.join('\n');
  el('misses').textContent = pretty(c.gaps);
  el('next').hidden = !run.next;
  el('improve').textContent = run.next === 'REPAIR' ? '按编译诊断让 Agent 修复' : '按未覆盖缺口追加测试';
  el('result-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  setStatus('双版本实测已完成并归档。');
}

async function refreshHistory() {
  if (!analysisId) {
    el('history-box').hidden = true;
    return;
  }
  try {
    const { plans } = await api('/api/business-junit/agent/list', { analysisId, limit: 30 });
    el('history').replaceChildren(...plans.flatMap(p => [null, ...p.runs].map(r => new Option(
      ['第 ' + p.round + ' 轮', p.names.length + ' 条', p.planId.slice(0, 8), r ? new Date(r.savedAt).toLocaleString() : '仅计划'].join(' · '),
      p.planId + '/' + (r?.runId ?? '')
    ))));
    el('history-box').hidden = !plans.length;
    if (plan) el('history').value = plan.planId + '/' + (run?.runId ?? '');
  } catch {
    el('history-box').hidden = true;
  }
}

async function loadModules() {
  const projectId = el('project').value;
  const base = el('base').value;
  const target = el('target').value;
  el('module').replaceChildren(new Option('根目录', ''));
  if (!projectId || !target) return;
  try {
    const params = new URLSearchParams({ projectId, revision: target, ...(base && { base }) });
    const { modules } = await api('/api/modules?' + params);
    const rows = modules.filter(m => m.javaFiles || m.base?.javaFiles);
    for (const row of rows.filter(m => m.module)) {
      el('module').add(new Option(row.module + ' · 变更 ' + row.production.total, row.module));
    }
    const changed = rows.filter(m => m.production.total > 0);
    if (changed.length === 1) el('module').value = changed[0].module;
    el('hint').textContent = rows.length + ' 个 Java 模块 · ' + changed.length + ' 个包含生产源码变更';
  } catch (error) {
    el('hint').textContent = '模块读取提示：' + error.message;
  }
}

async function loadRevisions() {
  resetStages(true);
  const projectId = el('project').value;
  if (!projectId) return;
  const items = await api('/api/revisions?projectId=' + encodeURIComponent(projectId));
  for (const id of ['base', 'target']) {
    el(id).replaceChildren(...items.map(v => new Option(v.sha.slice(0, 9) + ' · ' + v.subject, v.sha)));
  }
  if (projectId === 'defense-billing' && items.length >= 3) {
    // 默认自动选中 v1.0-baseline -> v1.1-buggy，最适合现场演示抓回归
    const v10 = items.find(v => /v1\.0/i.test(v.subject));
    const v11 = items.find(v => /v1\.1/i.test(v.subject));
    if (v10) el('base').value = v10.sha;
    if (v11) el('target').value = v11.sha;
  } else if (items.length > 1) {
    el('base').selectedIndex = 1;
  }
  await loadModules();
  setStatus(items.length < 2 ? '该项目提交少于 2 个，无法对比。' : '已加载提交列表，点击「分析版本变更并检查 Maven」开始。');
}

el('project').onchange = () => runTask('正在读取项目提交…', loadRevisions);
for (const id of ['base', 'target']) el(id).onchange = () => runTask('正在读取模块变更…', async () => { resetStages(true); await loadModules(); });
el('module').onchange = () => { resetStages(true); syncControls(); };
for (const id of ['send', 'approve', 'again']) el(id).onchange = syncControls;
el('issue').oninput = () => { if (plan) resetStages(false); syncControls(); };

el('fill-demo').onclick = () => {
  resetStages(false);
  el('issue').value = demoPrompt;
  syncControls();
};

el('scan').onclick = () => runTask('正在分析双版本变更并检查 Maven 工程…', async () => {
  resetStages(true);
  const { analysis } = await api('/api/analyze', {
    projectId: el('project').value,
    base: el('base').value,
    target: el('target').value,
    module: el('module').value,
    depth: 3
  });
  analysisId = analysis.analysisId;
  const preview = await api('/api/business-junit/agent/preview', { analysisId });
  showScope(preview);
  await refreshHistory();
  if (el('project').value === 'defense-billing' && !el('issue').value.trim()) {
    el('issue').value = demoPrompt;
  }
  el('issue').focus();
  setStatus('变更分析与 Maven 检查完成，请填写测试目的并确认外发范围。');
});

el('generate').onclick = () => runTask('DeepSeek Agent 正在按需查询调用图与源码并编写 JUnit…', async () => {
  const generated = await api('/api/business-junit/agent/draft', {
    analysisId: view.analysisId,
    scopeId: view.scopeId,
    issue: el('issue').value.trim(),
    allowRemote: true,
    allowSource: true
  });
  showPlan(generated);
  await refreshHistory();
});

el('execute').onclick = () => runTask('正在隔离临时副本中运行双版本原生 Maven 与稳定性复测…', async () => {
  el('approve').checked = el('again').checked = false;
  el('result-card').hidden = true;
  const result = await api('/api/business-junit/agent/execute', {
    planId: plan.planId,
    approvedCode: plan.codeHash,
    trustBuild: true
  });
  showRun(result);
  await refreshHistory();
});

el('improve').onclick = () => runTask('Agent 正在根据实测反馈改进测试文件…', async () => {
  el('again').checked = false;
  const improved = await api('/api/business-junit/agent/improve', {
    planId: plan.planId,
    runId: run.runId,
    allowRemote: true,
    allowSource: true
  });
  showPlan(improved);
  await refreshHistory();
});

el('restore').onclick = () => runTask('正在恢复历史 Agent 记录…', async () => {
  const [planId, runId] = el('history').value.split('/');
  if (!planId) return;
  const saved = await api('/api/business-junit/agent/review', { planId });
  analysisId = saved.analysisId;
  showScope(await api('/api/business-junit/agent/preview', { analysisId }));
  el('issue').value = saved.issue || '';
  showPlan(saved);
  if (runId) {
    const record = await api('/api/business-junit/agent/result', { runId });
    showRun({ ...record, runId });
  }
  await refreshHistory();
});

el('download').onclick = () => {
  if (!plan) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([plan.code], { type: 'text/plain;charset=utf-8' }));
  a.download = 'AgentRegressionTest.java';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
};

runTask('正在加载已登记项目…', async () => {
  const list = await api('/api/projects');
  el('project').replaceChildren(...list.map(id => new Option(id, id)));
  if (list.includes('defense-billing')) el('project').value = 'defense-billing';
  await loadRevisions();
});
