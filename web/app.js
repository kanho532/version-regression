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
