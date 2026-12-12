const byId = id => document.getElementById(id);
const names = { PASS: '通过', FAIL: '断言失败', ERROR: '执行错误', INCOMPLETE: '不完整',
  LEGACY: '早期归档', MISSING: '无结果', SKIPPED: '跳过', NOT_SELECTED: '未入选',
  BASE: '基线版本', TARGET: '目标版本', COMPARISON: '对照版本', UNKNOWN: '未标记版本' };
let runs = [];
let selectedId;
let revision = 0;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = String(text);
  if (className) node.className = className;
  return node;
}

function badge(status) {
  return element('span', names[status] || status, 'badge ' + status);
}

async function query(path) {
  const response = await fetch(path);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '无法读取记录');
  return data;
}

function caseView(item) {
  const panel = element('details');
  panel.open = ['FAIL', 'ERROR'].includes(item.status);
  const title = element('summary');
  title.append(element('span', item.title + ' · ' + item.caseId), badge(item.status));
  panel.append(title);
  if (item.test) panel.append(element('p', '测试方法　' + item.test));
  if (item.adjustmentReason) panel.append(element('p', '人工调整　' + item.adjustmentReason));
  if (item.error || item.reason) panel.append(element('p', item.error || item.reason, 'mismatch'));
  if (item.assertions.length) {
    const table = element('table');
    const head = table.createTHead().insertRow();
    for (const label of ['检查项', '预期', '实测']) head.append(element('th', label));
    const body = table.createTBody();
    for (const check of item.assertions) {
      const row = body.insertRow();
      row.append(element('td', check.field), element('td', check.expected),
        element('td', check.actual, check.actual !== check.expected ? 'mismatch' : ''));
    }
    panel.append(table);
  }
  for (const reason of item.reasons) {
    const chain = [...reason.path.map(edge => edge.from), reason.seed];
    panel.append(element('p', names[reason.side] + '　' + chain.join(' → '), 'path'));
    for (const edge of reason.path) panel.append(element('code', edge.path + ':' + edge.line), element('br'));
  }
  for (const file of item.evidence) {
    panel.append(element('p', (file.available ? '本地证据　' : '文件缺失　') + file.path));
  }
  return panel;
}

async function show(run) {
  const current = ++revision;
  selectedId = run?.runId;
  for (const button of byId('runs').children) {
    button.setAttribute('aria-current', String(button.dataset.id === selectedId));
  }
  const detail = byId('detail');
  if (!run) {
    detail.textContent = '没有匹配的运行记录';
    return;
  }
  if (run.status === 'LEGACY') {
    detail.textContent = run.runId + '　早期归档缺少计划编号，无法核对选择理由。';
    return;
  }
  detail.textContent = '正在核对计划…';
  try {
    const report = await query('/api/detail?' + new URLSearchParams({ runId: run.runId }));
    if (current !== revision) return;
    const section = element('section');
    const heading = element('div', null, 'pair');
    heading.append(element('h2', names[report.role] + ' · ' + report.sha.slice(0, 9)), badge(report.status));
    section.append(heading, element('p', '运行编号　' + report.runId),
      element('p', '实际提交　' + report.sha), element('p', '测试计划　' + report.planId),
      element('p', Object.entries(report.counts).map(([key, count]) => names[key] + ' ' + count).join('　')));
    if (report.dataset === 'surefire') {
      section.append(element('p', 'Surefire 导入　' + report.source.executionId + '　提交由导入者声明'));
    }
    if (report.error) section.append(element('p', report.error, 'mismatch'));
    if (report.unmatched.length) section.append(element('p', '未匹配结果 ' + report.unmatched.length + ' 条', 'mismatch'));
    detail.replaceChildren(section, element('h3', '用例与证据'), ...report.cases.map(caseView));
  } catch (error) {
    if (current === revision) detail.textContent = error.message;
  }
}

function filter() {
  const text = byId('search').value.trim().toLowerCase();
  const status = byId('status').value;
  const visible = runs.filter(run => (!status || run.status === status)
    && (run.runId + ' ' + run.sha).toLowerCase().includes(text));
  byId('count').textContent = visible.length + ' / ' + runs.length;
  byId('runs').replaceChildren(...visible.map(run => {
    const button = element('button');
    button.dataset.id = run.runId;
    button.title = run.runId;
    const line = element('div', null, 'pair');
    line.append(element('code', run.sha?.slice(0, 9) || '未知提交'), badge(run.status));
    button.append(line, element('time', names[run.role] + '　' + new Date(run.recordedAt).toLocaleString('zh-CN')));
    button.addEventListener('click', () => show(run));
    return button;
  }));
  show(visible.find(run => run.runId === selectedId) || visible[0]);
}

async function refresh() {
  byId('reload').disabled = true;
  try {
    const data = await query('/api/runs');
    runs = data.runs;
    byId('warnings').textContent = data.warnings.length ? data.warnings.length + ' 条归档无法读取' : '';
    filter();
  } catch (error) {
    byId('warnings').textContent = error.message;
  } finally {
    byId('reload').disabled = false;
  }
}

byId('search').addEventListener('input', filter);
byId('status').addEventListener('change', filter);
byId('reload').addEventListener('click', refresh);
refresh();

const workflow = byId('workflow');
const feedback = byId('feedback');
let draft;
let confirmed;
let pending = false;

async function submit(path, input) {
  const response = await fetch('/api/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

async function perform(message, operation) {
  if (pending) return;
  pending = true;
  feedback.textContent = message;
  byId('close').disabled = true;
  byId('inputs').disabled = true;
  byId('choices').disabled = true;
  byId('confirm').disabled = true;
  byId('execute').disabled = true;
  try {
    await operation();
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    pending = false;
    byId('close').disabled = false;
    byId('inputs').disabled = false;
    byId('choices').disabled = Boolean(confirmed);
    byId('confirm').disabled = false;
    byId('execute').disabled = false;
  }
}

function clearReview() {
  draft = null;
  confirmed = null;
  byId('review').hidden = true;
  byId('execute').hidden = true;
  byId('confirm').hidden = false;
  feedback.textContent = '';
}

byId('new').onclick = () => {
  workflow.showModal();
  if (draft) return;
  perform('正在读取项目…', async () => {
    const ids = await query('/api/projects');
    byId('project').replaceChildren(...ids.map(id => new Option(id, id)));
    feedback.textContent = ids.length ? '' : '请先在 .local/projects.json 登记项目，详见 README。';
    if (ids.length) await loadRevisions();
  });
};
byId('close').onclick = () => workflow.close();
workflow.oncancel = event => { if (pending) event.preventDefault(); };
byId('compare').oninput = clearReview;

async function loadRevisions() {
  byId('commits').replaceChildren();
  const projectId = byId('project').value;
  const commits = await query('/api/revisions?' + new URLSearchParams({ projectId }));
  byId('commits').replaceChildren(...commits.map(commit =>
    new Option([commit.date, commit.refs, commit.subject].filter(Boolean).join('　'), commit.sha)));
  feedback.textContent = '';
}

byId('project').onchange = () => {
  byId('base').value = '';
  byId('target').value = '';
  perform('正在读取提交…', loadRevisions);
};

function diffPanel(analysisId, file, index) {
  const paths = [...new Set([file.oldPath, file.newPath].filter(Boolean))];
  const title = file.kind + '　' + paths.join(' → ');
  if (!paths.every(path => path.startsWith('src/main/java/') && path.endsWith('.java'))) {
    return element('p', title);
  }
  const panel = element('details', null, 'diff');
  const code = element('pre', '正在读取差异…');
  panel.append(element('summary', title), code);
  panel.ontoggle = async () => {
    if (!panel.open || panel.dataset.loaded) return;
    try {
      const { patch } = await query('/api/diff?' + new URLSearchParams({ analysisId, index }));
      code.replaceChildren(...patch.split('\n').map(line => {
        const style = line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : '';
        return element('span', line + '\n', style);
      }));
      panel.dataset.loaded = 'true';
    } catch (error) {
      code.textContent = error.message;
    }
  };
  return panel;
}

function choice(item) {
  const block = element('div', null, 'choice');
  const label = element('label');
  const box = element('input');
  box.type = 'checkbox';
  box.checked = item.selected;
  const reason = element('input');
  reason.placeholder = '填写调整理由';
  reason.hidden = true;
  reason.maxLength = 300;
  box.onchange = () => {
    reason.hidden = box.checked === item.recommended;
    reason.required = !reason.hidden;
  };
  label.append(box, item.title + ' · ' + item.caseId);
  block.append(label);
  for (const evidence of item.reasons) {
    const path = [...evidence.path.map(edge => edge.from), evidence.seed];
    block.append(element('p', names[evidence.side] + '　' + path.join(' → '), 'path'));
  }
  block.append(reason);
  return block;
}

byId('compare').onsubmit = event => {
  event.preventDefault();
  clearReview();
  perform('正在读取两个提交并分析依赖…', async () => {
    const result = await submit('analyze', {
      projectId: byId('project').value, base: byId('base').value,
      target: byId('target').value, depth: Number(byId('depth').value),
    });
    draft = result.draft;
    const { baseSha, targetSha, changes, unboundTypes, diagnostics } = result.analysis;
    const summary = element('div');
    summary.append(element('code', baseSha.slice(0, 10) + ' → ' + targetSha.slice(0, 10)),
      element('p', '变更类型 ' + changes.length + ' 个　' + changes.map(change => change.type).join('、')));
    if (unboundTypes.length) summary.append(element('p', '未直接绑定用例　' + unboundTypes.join('、')));
    const issues = [...diagnostics.base, ...diagnostics.target];
    if (issues.length || diagnostics.outsideJavaScope.length) {
      summary.append(element('p', '解析诊断 ' + issues.length + ' 条，范围外文件 ' +
        diagnostics.outsideJavaScope.length + ' 个，请复核测试范围。', 'mismatch'));
    }
    const diffs = result.analysis.files.map((file, index) => diffPanel(result.analysis.analysisId, file, index));
    byId('choices').replaceChildren(summary, ...diffs, ...draft.items.map(choice));
    byId('review').hidden = false;
    feedback.textContent = '已勾选推荐用例，可调整后确认。';
  });
};

byId('review').onsubmit = event => {
  event.preventDefault();
  if (!draft || confirmed) return;
  const edits = [];
  byId('choices').querySelectorAll('.choice').forEach((block, index) => {
    const item = draft.items[index];
    const [box, reason] = block.querySelectorAll('input');
    if (box.checked !== item.recommended) {
      edits.push({ caseId: item.caseId, selected: box.checked, reason: reason.value });
    }
  });
  perform('正在确认…', async () => {
    const plan = await submit('confirm', { draftId: draft.planId, adjustments: edits });
    confirmed = { ...plan, requestId: crypto.randomUUID() };
    byId('confirm').hidden = true;
    feedback.textContent = '已确认计划　' + plan.planId;
    byId('execute').hidden = false;
  });
};

byId('execute').onclick = () => perform('正在执行订单样例，请稍候…', async () => {
  const run = await submit('execute', confirmed);
  if (run.status === 'RUNNING') {
    feedback.textContent = '任务仍在执行，再次点击可查询同一请求。';
    return;
  }
  if (run.status === 'INTERRUPTED') throw new Error('执行进程已中断，请重新生成计划。');
  selectedId = run.runId;
  byId('search').value = '';
  byId('status').value = '';
  clearReview();
  workflow.close();
  await refresh();
});
