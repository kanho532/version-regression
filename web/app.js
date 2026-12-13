import { replayView } from './replay-view.js';
import { compareIntegration } from './integration-diff.js';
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

function callPaths(item) {
  if (!item.methodPaths?.length) return document.createDocumentFragment();
  const panel = element('details', null, 'call-paths');
  panel.append(element('summary', '静态方法调用链（' + item.methodPaths.length + '）'),
    element('p', '从用例绑定类追踪到变更方法。实际运行是否经过该路径，需结合覆盖率核对。'));
  const name = method => method.type + '.' + method.signature;
  for (const route of item.methodPaths) {
    const block = element('div', null, 'route');
    block.append(element('strong', names[route.side] + ' · ' + route.calls.length + ' 层'));
    const steps = element('ol');
    for (const edge of route.calls) {
      const step = element('li');
      step.append(element('code', name(edge.from)), element('small',
        (edge.kind === 'METHOD_REFERENCE' ? '方法引用' : '调用') + '　' + edge.path + ':' + edge.line));
      steps.append(step);
    }
    const last = element('li', null, 'path');
    last.append(element('code', name(route.changed)), element('small', '变更方法'));
    steps.append(last);
    block.append(steps);
    panel.append(block);
  }
  return panel;
}

function methodPanel(changes, open = false) {
  const panel = element('details', null, 'methods');
  const rows = changes.flatMap(change => (change.methods ?? []).map(method => ({ ...method, type: change.type })));
  if (!rows.length) return document.createDocumentFragment();
  panel.open = open;
  panel.append(element('summary', '变更方法与构造器（' + rows.length + '）'),
    element('p', '以下为关联类中的代码变化，依赖路径按类分析。'));
  const kinds = { ADDED: '新增', MODIFIED: '修改', DELETED: '删除' };
  for (const row of rows) {
    const entry = element('div');
    entry.append(element('span', kinds[row.kind] ?? row.kind, 'badge'),
      element('code', row.type + '.' + row.signature));
    for (const [label, loc] of [['基线', row.before], ['目标', row.after]]) {
      if (loc) entry.append(element('p', label + '　' + loc.path + ':' + loc.startLine + '–' + loc.endLine));
    }
    panel.append(entry);
  }
  return panel;
}

function caseView(item, runId, changes) {
  const panel = element('details');
  panel.open = ['FAIL', 'ERROR'].includes(item.status);
  const title = element('summary');
  title.append(element('span', item.title + ' · ' + item.caseId), badge(item.status));
  panel.append(title);
  if (item.test) panel.append(element('p', '测试方法　' + item.test));
  if (item.coverage) panel.append(coveragePanel(item.coverage, true));
  if (item.adjustmentReason) panel.append(element('p', '人工调整　' + item.adjustmentReason));
  if (item.error || item.reason) panel.append(element('p', item.error || item.reason, 'mismatch'));
  for (const event of item.diagnostics ?? []) {
    panel.append(element('p', event.kind + '　' + event.message, 'mismatch'));
  }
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
  panel.append(testReason(item));
  for (const reason of item.reasons) {
    const chain = [...reason.path.map(edge => edge.from), reason.seed];
    panel.append(element('p', names[reason.side] + '　' + chain.join(' → '), 'path'));
    for (const edge of reason.path) panel.append(element('code', edge.path + ':' + edge.line), element('br'));
  }
  const seeds = new Set(item.reasons.map(r => r.seed));
  if (item.stacks?.length) {
    const observed = element('details', null, 'runtime-stacks');
    observed.append(element('summary', '运行时调用栈（' + item.stacks.length + '）'),
      element('p', '订单样例探针采集，仅记录折扣与库存入口的当前线程。'));
    for (const stack of item.stacks) {
      const list = element('ol');
      for (const frame of stack) {
        const step = element('li');
        step.append(element('code', frame.type + '.' + frame.signature + ' · 第 ' + frame.line + ' 行'));
        list.append(step);
      }
      observed.append(list);
    }
    observed.append(element('p', item.observedPaths.length
      ? '已匹配同版本静态路径 ' + item.observedPaths.length + ' 条'
      : '没有匹配的同版本静态路径。', 'path'));
    panel.append(observed);
  }
  panel.append(callPaths(item), methodPanel(changes.filter(c => seeds.has(c.type))));
  for (const file of item.evidence) {
    const image = file.kind === 'screenshot';
    const label = image ? '失败截图' : 'Playwright 追踪包';
    if (!file.available) {
      panel.append(element('p', label + '不可用', 'mismatch'));
      continue;
    }
    const link = element('a', '下载' + label + ' · ' + Math.ceil(file.bytes / 1024) + ' KB', 'artifact');
    link.href = '/api/evidence?' + new URLSearchParams({ runId, caseId: item.caseId, kind: file.kind });
    link.download = image ? 'failure.png' : 'trace.zip';
    panel.append(link);
    if (image) {
      const preview = element('img', null, 'failure-preview');
      preview.alt = item.caseId + ' 失败截图';
      preview.loading = 'lazy';
      preview.onerror = () => preview.replaceWith(element('p', '截图无法读取，请刷新记录。', 'mismatch'));
      preview.src = link.href;
      panel.append(preview);
    }
  }
  return panel;
}

const outcomes = { NEW_FAILURE: '新增失败', PERSISTENT_FAILURE: '持续失败', FIXED: '已修复',
  STABLE_PASS: '持续通过', UNCOMPARABLE: '不可比较' };
const exclusions = { DUPLICATE_REPORT: '重复导入同一份 XML', TEST_ADDED: '目标版本新增测试', TEST_REMOVED: '目标版本未发现原测试，请检查绑定', TEST_DEPENDENCY_CHANGED: '跨文件测试依赖已变化', TEST_SOURCE_UNKNOWN: '测试源码缺失或方法不唯一', TEST_METHOD_CHANGED: '测试方法已变化',
  TEST_CONTEXT_CHANGED: '测试共享上下文已变化', NO_BASELINE_VERDICT: '旧计划未记录基线结果', DIFFERENT_EXECUTOR: '执行器不同', CATALOG_CHANGED: '目录增删', REVISION_CHANGED: '用例修订变化',
  NO_VERDICT: '缺少可比结论', CONTRACT_CHANGED: '用例定义或判定规则变化' };

function repeatPanel(target) {
  const panel = element('details', null, 'repeat-results');
  const summary = element('summary', '同一提交的重复运行');
  const body = element('div');
  body.setAttribute('aria-live', 'polite');
  panel.append(summary, body);
  let request = 0;
  panel.ontoggle = async () => {
    const current = ++request;
    if (!panel.open) return;
    body.textContent = '正在核对用例修订、断言与测试源码…';
    try {
      const data = await query('/api/repeats?' + new URLSearchParams({ runId: target.runId }));
      if (current !== request) return;
      const patterns = { MIXED: '通过与失败并存', ALL_FAIL: '重复失败', ALL_PASS: '重复通过', INSUFFICIENT: '可比结果不足' };
      body.replaceChildren(element('p', '同一提交共 ' + data.runs.length + ' 次运行，含当前记录。以当前运行的判定条件为准，至少需要两次可比结果。'),
        element('p', '结果波动可能与环境、数据或执行顺序有关。外部报告的提交由导入者声明。'));
      const runs = new Map(data.runs.map(r => [r.runId, r]));
      for (const item of data.cases) {
        const row = element('details');
        row.open = item.pattern === 'MIXED';
        row.append(element('summary', item.caseId + ' · ' + patterns[item.pattern] + '　通过 ' + item.pass +
          '　失败 ' + item.fail + '　排除 ' + item.excluded, item.pattern === 'MIXED' ? 'mismatch' : ''));
        row.append(element('p', item.title + ' · v' + item.revision));
        for (const observation of item.observations) {
          const run = runs.get(observation.runId);
          const entry = element('p', (names[observation.status] ?? observation.status) + ' · ' +
            new Date(run.recordedAt).toLocaleString('zh-CN') +
            (observation.reason ? ' · 排除原因　' + (exclusions[observation.reason] ?? observation.reason) : ''));
          if (observation.duplicateOf) {
            entry.append(element('br'), element('code', '计入记录 ' + observation.duplicateOf),
              element('br'), element('code', 'XML SHA-256 ' + observation.fingerprint));
          }
          if (run.runId === data.runId) entry.append(element('code', '　当前运行 ' + run.runId));
          else {
            const open = element('button', run.runId);
            open.type = 'button';
            open.onclick = () => {
              byId('search').value = run.runId;
              byId('status').value = '';
              selectedId = run.runId;
              filter();
            };
            entry.append(element('br'), open);
          }
          row.append(entry);
        }
        body.append(row);
      }
    } catch (error) {
      if (current === request) body.textContent = error.message;
    }
  };
  return panel;
}

function comparisonPanel(target) {
  const panel = element('details', null, 'run-comparison');
  panel.append(element('summary', '与其他运行对比'));
  const choices = runs.filter(r => r.status !== 'LEGACY' && r.runId !== target.runId &&
    r.scope === target.scope && r.dataset === target.dataset);
  if (!choices.length) {
    panel.append(element('p', '没有同一范围和执行器的其他运行。'));
    return panel;
  }
  const base = element('select');
  base.setAttribute('aria-label', '对比基线运行');
  base.add(new Option('选择基线运行，当前记录作为目标', ''));
  for (const r of choices) {
    base.add(new Option(r.sha.slice(0, 9) + ' · ' + names[r.status] + ' · ' +
      new Date(r.recordedAt).toLocaleString('zh-CN') + ' · ' + r.runId, r.runId));
  }
  const results = element('div');
  results.setAttribute('aria-live', 'polite');
  panel.append(base, results);
  let request = 0;
  base.onchange = async () => {
    const current = ++request;
    results.textContent = base.value ? '正在对比…' : '';
    if (!base.value) return;
    try {
      const data = await query('/api/compare-runs?' + new URLSearchParams({ baseRun: base.value, targetRun: target.runId }));
      if (request !== current) return;
      const table = element('table');
      const head = table.createTHead().insertRow();
      for (const name of ['用例', '基线', '目标', '变化']) head.append(element('th', name));
      const body = table.createTBody();
      const verdict = (state, rev) => state === 'ABSENT' ? '目录无此项' : names[state] + ' · v' + rev;
      for (const item of data.cases) {
        const row = body.insertRow();
        const cell = element('td', outcomes[item.outcome],
          ['NEW_FAILURE', 'PERSISTENT_FAILURE'].includes(item.outcome) ? 'FAIL' : item.outcome === 'FIXED' ? 'PASS' : '');
        if (item.reason) cell.append(element('br'), element('small', exclusions[item.reason]));
        row.append(element('td', item.caseId), element('td', verdict(item.before, item.beforeRevision)),
          element('td', verdict(item.after, item.afterRevision)), cell);
      }
      const download = element('a', '下载离线对比报告（HTML）');
      download.href = '/api/comparison-report?' + new URLSearchParams({ baseRun: data.baseRun, targetRun: data.targetRun });
      download.download = '';
      const open = element('button', '查看基线运行证据');
      open.onclick = () => {
        byId('search').value = data.baseRun;
        byId('status').value = '';
        selectedId = data.baseRun;
        filter();
      };
      const wrap = element('div', null, 'scroll-table');
      wrap.append(table);
      results.replaceChildren(element('code', data.baseSha.slice(0, 10) + ' → ' + data.targetSha.slice(0, 10)),
        element('p', Object.entries(data.counts).map(([key, count]) => outcomes[key] + ' ' + count).join('　')),
        wrap, open, element('br'), download);
    } catch (error) {
      if (request === current) results.textContent = error.message;
    }
  };
  return panel;
}

function scheduleReplay(data) {
  if (data.unavailable) return element('p', data.unavailable, 'mismatch');
  const block = element('div', null, 'schedule-replay');
  block.append(element('strong', '原计划与排序计划回放'),
    element('p', '假设换序不改变目标测试结果。位次按用例数计算，实际执行顺序和耗时未经验证。'));
  function first(label, valid, before, after, missing) {
    const message = !valid ? missing : before === null ? '未发现' : '原计划第 ' + before + ' 位 → 排序后第 ' + after + ' 位';
    block.append(element('p', label + '　' + message));
  }
  first('首个断言失败', data.complete, data.originalFirstFailure, data.scheduledFirstFailure, '目标结果不完整');
  first('首个新增失败', data.comparable, data.originalFirstNewFailure, data.scheduledFirstNewFailure, '基线与目标结果无法完整比较');
  if (!data.complete) return block;
  const label = element('label', '模拟执行用例数');
  const slider = element('input');
  slider.type = 'range';
  slider.min = '1';
  slider.max = String(data.rows.length);
  slider.value = '1';
  label.append(slider);
  const output = element('div');
  output.setAttribute('aria-live', 'polite');
  const orders = ['original', 'scheduled'].map(key => [...data.rows].sort((a, b) => a[key] - b[key]));
  function update() {
    const count = slider.valueAsNumber;
    output.replaceChildren(element('strong', '执行前 ' + count + ' / ' + data.rows.length + ' 条用例'));
    orders.forEach((order, index) => {
      const selected = order.slice(0, count);
      const failures = selected.filter(row => row.failed);
      const added = failures.filter(row => row.newFailure);
      const title = (index ? '排序后' : '原计划') + '　断言失败 ' + failures.length +
        (data.comparable ? '，其中新增 ' + added.length : '');
      output.append(element('p', title), element('small', selected.map(row => row.caseId +
        (row.newFailure ? '（新增失败）' : row.failed ? '（失败）' : '')).join(' → ')));
    });
  }
  slider.oninput = update;
  update();
  block.append(label, output);
  return block;
}

function junitPatch(planId, test, dependency) {
  const params = new URLSearchParams({ planId, test });
  if (dependency !== undefined) params.set('dependency', dependency);
  return patchPanel(dependency === undefined ? '查看测试文件差异' : '查看辅助文件差异', '/api/junit-diff?' + params);
}

function dependencyRoutes(item, planId) {
  if (!item?.dependencyPaths?.length) return document.createDocumentFragment();
  const details = element('details', null, 'test-routes');
  details.append(element('summary', '查看测试依赖路径 · ' + item.changedDependencies.length + ' 个文件'),
    element('p', '每版展示一条最短静态引用路径，仅供复核。'));
  for (const { file, base, target } of item.dependencyPaths) {
    details.append(element('strong', file));
    for (const [label, path] of [['基线', base], ['目标', target]]) {
      details.append(element('p', label + '　' + (path ? path.join(' → ') : '未发现可达路径')));
    }
    details.append(junitPatch(planId, item.test, item.changedDependencies.indexOf(file)));
  }
  if (item.dependencyPaths.length < item.changedDependencies.length) {
    details.append(element('p', '仅展开前 ' + item.dependencyPaths.length + ' 个文件的路径。'));
  }
  return details;
}

function schedulePanel(schedule, planId, cases = [], replay) {
  const panel = element('details', null, 'schedule');
  panel.append(element('summary', '执行前排序 · ' + (schedule.strategy === 'TOTAL' ? '总覆盖行优先' : '新增覆盖行优先')),
    element('p', '基线提交　' + schedule.baseSha),
    element('p', '原计划　' + schedule.parentPlanId),
    element('p', '按基线报告中的变更行命中数安排，以下为计划顺序。'));
  const list = element('ol');
  if (replay) panel.append(scheduleReplay(replay));
  const bindings = new Map(schedule.evidence.map(item => [item.caseId, item]));
  const results = new Map(cases.map(item => [item.caseId, item]));
  for (const step of schedule.steps) {
    const binding = bindings.get(step.caseId);
    const before = binding?.status;
    const target = results.get(step.caseId);
    const comparison = target?.baselineComparison;
    const verdict = comparison ? ' → 目标' + (names[target.status] ?? target.status) + ' · ' +
      (exclusions[comparison.reason] ?? outcomes[comparison.outcome]) : '';
    const dependencies = binding?.changedDependencies ?? [];
    list.append(element('li', step.caseId + '　命中 ' + step.hit + ' 行，新增 ' + step.added +
      ' 行，累计 ' + step.cumulative + '/' + schedule.totalLines +
      '　基线' + (names[before] ?? '结果未记录') + verdict +
      (!comparison && exclusions[binding?.sourceCheck] ? ' · ' + exclusions[binding.sourceCheck] : '') +
      (dependencies.length ? ' · ' + dependencies.join('、') : '')));
    list.lastElementChild.append(dependencyRoutes(binding, planId));
  }
  panel.append(list);
  return panel;
}

function priorityPanel(data) {
  const panel = element('details', null, 'priority');
  panel.append(element('summary', '用例优先级回放'));
  if (data.unavailable) {
    panel.append(element('p', data.unavailable, 'mismatch'));
    return panel;
  }
  const labels = { PLAN: '计划顺序', TOTAL: '总覆盖行优先', ADDITIONAL: '新增覆盖行优先' };
  panel.append(element('p', '基于本次执行后采集的覆盖数据，回放不同顺序。相同分数沿用计划顺序，未改变实际执行。'),
    element('p', '每一步统计已覆盖的变更行占全部 ' + data.totalLines + ' 条可执行变更行的比例，再取平均。'));
  if (!data.validVerdicts) panel.append(element('p', '存在无有效结论的用例，无法计算首次失败位置。'));
  for (const order of data.orders) {
    const block = element('details');
    const failure = !data.validVerdicts ? '首次失败未知' :
      order.firstFailure ? '第 ' + order.firstFailure + ' 条首次失败' : '无失败';
    block.append(element('summary', labels[order.strategy] + ' · 平均 ' + percent(order.meanPrefixCoverage) + ' · ' + failure));
    const list = element('ol');
    for (const step of order.steps) {
      list.append(element('li', step.caseId + '　新增 ' + step.added + ' 行，累计 ' + step.cumulative + '/' + data.totalLines));
    }
    block.append(list);
    panel.append(block);
  }
  return panel;
}

function coveragePanel(data, isolated = false) {
  const panel = element('details', null, 'coverage');
  const ratio = data.ratio == null ? '无可计算行' : percent(data.ratio);
  panel.append(element('summary', (isolated ? '单用例' : '') + '变更行覆盖率 · ' + ratio + '（' + data.hit + '/' + data.total + '）'),
    element('p', (isolated ? '单独执行该测试方法所得。' : '本次构建整体统计。') + '仅计报告中有指令的目标变更行。部分覆盖 ' + data.partial +
      ' 行计入命中，未覆盖 ' + data.missed + ' 行。'));
  for (const file of data.changes) {
    panel.append(element('p', file.path));
    if (!file.reported) panel.append(element('p', '报告缺少此文件，已排除。', 'mismatch'));
    else if (!file.lines.length) panel.append(element('p', '变更范围内无指令记录。'));
    for (const line of file.lines) {
      const state = !line.covered ? '未覆盖' : line.missed ? '部分覆盖' : '已覆盖';
      panel.append(element('p', '第 ' + line.line + ' 行 · ' + state + ' · 命中指令 ' + line.covered +
        '/' + (line.covered + line.missed), line.missed ? 'mismatch' : 'path'));
    }
  }
  if (data.missingFiles) panel.open = true;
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
    const download = element('a', '下载离线回归报告（HTML）');
    download.href = '/api/report?' + new URLSearchParams({ runId: report.runId });
    download.download = '';
    section.append(download);
    if (report.schedule) section.append(schedulePanel(report.schedule, report.planId, report.cases, report.scheduleReplay));
    if (report.dataset === 'surefire') {
      section.append(element('p', 'Surefire 导入　' + report.source.executionId +
        (report.source.versionSource === 'LOCAL_MAVEN' ? '　本机 Maven 执行，已核对检出提交' : '　提交由导入者声明')));
      if (report.coverage) section.append(coveragePanel(report.coverage));
      if (report.priority) section.append(priorityPanel(report.priority));
    }
    if (report.error) section.append(element('p', report.error, 'mismatch'));
    if (report.unmatched.length) section.append(element('p', '未匹配结果 ' + report.unmatched.length + ' 条', 'mismatch'));
    detail.replaceChildren(section, comparisonPanel(report), repeatPanel(report), element('h3', '用例与证据'),
      ...report.cases.map(item => caseView(item, report.runId, report.methodChanges ?? [])));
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
  byId('save-review').disabled = true;
  byId('execute').disabled = true;
  byId('import-fields').disabled = true;
  byId('schedule-fields').disabled = true;
  byId('isolated-fields').disabled = true;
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
    byId('save-review').disabled = false;
    byId('execute').disabled = false;
    byId('import-fields').disabled = false;
    byId('schedule-fields').disabled = false;
    byId('isolated-fields').disabled = false;
  }
}

function clearReview() {
  byId('junit-panel').hidden = true;
  byId('junit-panel').open = false;
  byId('junit-methods').replaceChildren();
  byId('isolated-panel').hidden = true;
  byId('isolated-panel').open = false;
  byId('isolated-form').reset();
  byId('isolated-preview').replaceChildren();
  byId('schedule-panel').hidden = true;
  byId('schedule-panel').open = false;
  byId('schedule-form').reset();
  byId('schedule-preview').replaceChildren();
  resetImport();
  byId('import-panel').hidden = true;
  byId('import-panel').open = false;
  byId('import-form').reset();
  draft = null;
  confirmed = null;
  byId('review').hidden = true;
  byId('execute').hidden = true;
  byId('confirm').hidden = false;
  byId('save-review').hidden = false;
  feedback.textContent = '';
}

byId('new').onclick = () => {
  if (byId('compare').hidden) clearReview();
  byId('compare').hidden = false;
  workflow.showModal();
  if (draft) return;
  perform('正在读取项目…', async () => {
    const ids = await query('/api/projects');
    byId('project').replaceChildren(...ids.map(id => new Option(id, id)));
    feedback.textContent = ids.length ? '' : '请在工作台根目录运行 npm run project:add -- 项目编号 "本地仓库路径"，再重新打开此窗口。';
    if (ids.length) await loadRevisions();
  });
};
byId('close').onclick = () => workflow.close();
workflow.oncancel = event => { if (pending) event.preventDefault(); };
byId('compare').oninput = clearReview;

async function loadRevisions() {
  resetAnalysisPicker();
  byId('commits').replaceChildren();
  const projectId = byId('project').value;
  const commits = await query('/api/revisions?' + new URLSearchParams({ projectId }));
  byId('commits').replaceChildren(...commits.map(commit =>
    new Option([commit.date, commit.refs, commit.subject].filter(Boolean).join('　'), commit.sha)));
  feedback.textContent = '';
}

function modulePicker(container, project, ref, field, label, baseline) {
  const button = element('button', label);
  button.type = 'button';
  const select = element('select');
  select.setAttribute('aria-label', label + '结果');
  const status = element('small');
  status.setAttribute('role', 'status');
  const detail = element('small');
  const labels = { ADDED: '新增', DELETED: '已移除', MODIFIED: '变更', UNCHANGED: '未变' };
  let rows = [];
  container.append(button, select, status, detail);
  let generation = 0;
  function reset() {
    generation++;
    rows = [];
    detail.textContent = '';
    select.replaceChildren();
    select.hidden = true;
    button.disabled = false;
    status.textContent = '';
  }
  reset();
  project.addEventListener('change', reset);
  ref.addEventListener('input', reset);
  baseline?.addEventListener('input', reset);
  field.addEventListener('input', () => { select.selectedIndex = 0; detail.textContent = ''; });
  select.onchange = () => {
    if (select.selectedIndex <= 0) { detail.textContent = ''; return; }
    const index = select.selectedIndex;
    field.value = select.value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    select.selectedIndex = index;
    const row = rows[index - 1];
    if (row?.base) {
      const counts = c => '新增 ' + c.added + '、修改 ' + c.modified + '、删除 ' + c.deleted;
      detail.textContent = '生产源码 ' + counts(row.production) + '。测试源码 ' + counts(row.tests) +
        '。生产资源 ' + counts(row.resources.production) + '。测试资源 ' + counts(row.resources.tests) +
        (row.pomChanged ? '。pom.xml 有变更。' : '。');
      for (const service of row.resources.services) {
        detail.append(element('p', '服务配置 · ' + labels[service.kind] + ' · ' + service.path));
      }
    }
  };
  button.onclick = async () => {
    reset();
    const revision = ref.value.trim();
    if (!revision) { status.textContent = '请先填写版本。'; return; }
    const current = generation;
    button.disabled = true;
    status.textContent = '正在读取提交目录…';
    try {
      const base = baseline?.value.trim();
      const data = await query('/api/modules?' + new URLSearchParams({ projectId: project.value, revision, ...(base ? { base } : {}) }));
      if (current !== generation) return;
      select.add(new Option('选择模块填入目录', ''));
      rows = data.modules;
      for (const row of rows) {
        const prefix = row.status ? labels[row.status] + ' · ' : '';
        const count = key => row.base ? row.base[key] + '→' + row[key] : row[key];
        select.add(new Option(prefix + (row.module || '根目录') + ' · 生产 ' + count('javaFiles') +
          ' · 测试 ' + count('testFiles') + (row.pom ? ' · Maven' : ''), row.module));
      }
      select.hidden = !data.modules.length;
      status.textContent = (data.baseSha ? data.baseSha.slice(0, 10) + ' → ' : '') + data.sha.slice(0, 10) + ' · ' + data.modules.length + ' 个 Java 目录' +
        (data.unsupported.length ? ' · 不支持的路径 ' + data.unsupported.join('、') : '');
    } catch (error) {
      if (current === generation) status.textContent = error.message;
    } finally {
      if (current === generation) button.disabled = false;
    }
  };
  return reset;
}

const resetAnalysisPicker = modulePicker(byId('analysis-picker'), byId('project'), byId('target'),
  byId('analysis-module'), '查找版本模块', byId('base'));
byId('project').onchange = () => {
  byId('base').value = '';
  byId('analysis-module').value = '';
  byId('target').value = '';
  perform('正在读取提交…', loadRevisions);
};

function diffPanel(analysisId, file, index, module) {
  const paths = [...new Set([file.oldPath, file.newPath].filter(Boolean))];
  const title = file.kind + '　' + paths.join(' → ');
  if (!paths.every(path => path.startsWith((module ? module + '/' : '') + 'src/main/java/') && path.endsWith('.java'))) {
    return element('p', title);
  }
  return patchPanel(title, '/api/diff?' + new URLSearchParams({ analysisId, index }));
}

function patchPanel(title, url) {
  const panel = element('details', null, 'diff');
  const code = element('pre', '正在读取差异…');
  panel.append(element('summary', title), code);
  panel.ontoggle = async () => {
    if (!panel.open || panel.dataset.loaded) return;
    try {
      const { patch, message } = await query(url);
      if (!patch) {
        code.textContent = message || '无文本差异';
        panel.dataset.loaded = 'true';
        return;
      }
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

function testReason(item) {
  if (!item.junit) return document.createDocumentFragment();
  const reason = exclusions[item.testImpact.kind] ?? '测试源码未发现变化';
  const files = item.testImpact.changedDependencies;
  return element('p', item.junit + ' · ' + reason + (files.length ? ' · ' + files.join('、') : ''), 'path');
}

function choice(item) {
  const block = element('div', null, 'choice');
  const label = element('label');
  const box = element('input');
  box.type = 'checkbox';
  box.checked = item.selected;
  const reason = element('input');
  reason.placeholder = '填写调整理由';
  reason.value = item.adjustmentReason ?? '';
  reason.hidden = item.selected === item.recommended || draft.status === 'CONFIRMED';
  reason.required = !reason.hidden;
  reason.maxLength = 300;
  box.onchange = () => {
    reason.hidden = box.checked === item.recommended;
    reason.required = !reason.hidden;
  };
  label.append(box, item.title + ' · ' + item.caseId);
  block.append(label, testReason(item));
  for (const evidence of item.reasons) {
    const path = [...evidence.path.map(edge => edge.from), evidence.seed];
    block.append(element('p', names[evidence.side] + '　' + path.join(' → '), 'path'));
  }
  if (draft.status === 'CONFIRMED' && item.adjustmentReason) block.append(element('p', '人工调整　' + item.adjustmentReason));
  block.append(callPaths(item), reason);
  return block;
}

byId('compare').onsubmit = event => {
  event.preventDefault();
  clearReview();
  perform('正在读取两个提交并分析依赖…', async () => {
    const result = await submit('analyze', {
      projectId: byId('project').value, base: byId('base').value,
      target: byId('target').value, module: byId('analysis-module').value.trim(), depth: Number(byId('depth').value),
    });
    renderReview(result);
  });
};

function reviewEdits() {
  const edits = [];
  byId('choices').querySelectorAll('.choice').forEach((block, index) => {
    const item = draft.items[index];
    const [box, reason] = block.querySelectorAll('input');
    if (box.checked !== item.recommended) {
      edits.push({ caseId: item.caseId, selected: box.checked, reason: reason.value });
    }
  });
  return edits;
}

byId('review').oninput = () => {
  if (draft && !confirmed) feedback.textContent = '有未保存的调整，刷新前请保存草稿。';
};

byId('save-review').onclick = () => {
  if (!draft || confirmed) return;
  perform('正在保存草稿…', async () => {
    const saved = await submit('save-review', { draftId: draft.planId, adjustments: reviewEdits() });
    Object.assign(draft, saved);
    const idLabel = byId('choices').querySelector('[data-draft-id]');
    if (idLabel) idLabel.textContent = saved.planId;
    feedback.textContent = '草稿已保存，可从计划历史继续调整。编号　' + saved.planId;
  });
};

byId('review').onsubmit = event => {
  event.preventDefault();
  if (!draft || confirmed) return;
  perform('正在确认…', async () => {
    const plan = await submit('confirm', { draftId: draft.planId, adjustments: reviewEdits() });
    renderConfirmed(plan);
  });
};

byId('execute').onclick = () => perform('正在执行订单样例，请稍候…', async () => {
  const run = await submit('execute', confirmed);
  if (run.status === 'RUNNING') {
    feedback.textContent = '任务仍在执行，再次点击可查询同一请求。';
    return;
  }
  if (run.status === 'INTERRUPTED') throw new Error('执行进程已中断，请重新生成计划。');
  await openResult(run);
});

async function openResult(run) {
  selectedId = run.runId;
  byId('search').value = '';
  byId('status').value = '';
  clearReview();
  workflow.close();
  await refresh();
}

let upload;
function resetImport() {
  upload = null;
  byId('bindings').replaceChildren();
  byId('import-button').textContent = '预览测试方法';
}

function encodeReport(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.readAsDataURL(file);
  });
}

byId('xml-files').onchange = resetImport;
byId('coverage-file').onchange = resetImport;
byId('build-id').oninput = resetImport;
byId('import-form').onsubmit = event => {
  event.preventDefault();
  if (!confirmed) return;
  perform(upload ? '正在导入…' : '正在核对报告…', async () => {
    if (upload) {
      const bindings = [...byId('bindings').querySelectorAll('select')]
        .filter(s => s.value).map(s => [s.dataset.id, s.value]);
      if (!bindings.length) throw Error('请至少绑定一个测试方法');
      if (new Set(bindings.map(b => b[1])).size !== bindings.length) throw Error('同一方法只能绑定一个用例');
      const result = await submit('surefire', { ...upload, preview: false, bindings });
      await openResult(result);
      return;
    }
    const files = [...byId('xml-files').files];
    const coverage = byId('coverage-file').files[0];
    if (files.length > 30 || files.reduce((n, f) => n + f.size, coverage?.size ?? 0) > 8388608 ||
        files.some(f => !f.size) || coverage?.size === 0) {
      throw Error('请选择 1 至 30 份非空报告，合计不超过 8 MiB');
    }
    const data = { planId: confirmed.planId, sha: confirmed.targetSha,
      executionId: byId('build-id').value.trim(), documents: await Promise.all(files.map(encodeReport)) };
    if (coverage) data.coverage = await encodeReport(coverage);
    const preview = await submit('surefire', { ...data, preview: true, bindings: [] });
    if (!preview.tests.length) throw Error('报告中没有测试方法');
    const block = byId('bindings');
    if (preview.coverage) block.append(coveragePanel(preview.coverage));
    const methods = new Map();
    for (const t of preview.tests) methods.set(t.test, methods.has(t.test) ? 'DUPLICATE' : t.status);
    block.append(element('p', '共 ' + preview.tests.length + ' 条结果。重复方法无法绑定，未绑定的用例记为缺失。'));
    for (const item of preview.cases) {
      const label = element('label', item.title + ' · ' + item.caseId + ' · v' + item.revision);
      const select = element('select');
      select.dataset.id = item.caseId;
      select.add(new Option('未绑定', ''));
      for (const [method, status] of methods) {
        const option = new Option((names[status] ?? '重复') + ' · ' + method, method);
        if (item.requiredTest && item.requiredTest !== method) continue;
        option.disabled = status === 'DUPLICATE';
        option.selected = !option.disabled && item.requiredTest === method;
        select.add(option);
      }
      if (item.requiredTest) {
        select.value = methods.has(item.requiredTest) && methods.get(item.requiredTest) !== 'DUPLICATE' ? item.requiredTest : '';
        select.disabled = true;
        label.append(element('small', '　计划绑定 ' + item.requiredTest));
      }
      label.append(select);
      block.append(label);
    }
    const check = element('input');
    check.type = 'checkbox';
    check.required = true;
    const label = element('label');
    label.append(check, ' 已核对构建对应上述目标提交');
    block.append(label);
    upload = data;
    byId('import-button').textContent = '确认导入';
    feedback.textContent = '报告已解析，请核对方法与用例的对应关系。';
  });
};

const lab = byId('lab');
const batch = byId('batch');
const sample = byId('sample');
const metrics = byId('metrics');
const strategies = { full: '全量', file: '文件映射', direct: '直接类关联', target3: '目标版三层',
  dual1: '双版本一层', dual2: '双版本两层', dual3: '双版本三层' };
const percent = value => value == null ? '—' : Number((100 * value).toFixed(1)) + '%';
const caseList = ids => ids.join('、') || '无';
let samples = [];
let labRequest = 0;

function serviceEvidence(block, services = []) {
  for (const service of services) {
    const panel = element('section');
    panel.append(element('strong', '服务提供者变更'), element('br'), element('code', service.path),
      element('p', '基线顺序　' + (service.before.join(' → ') || '无')),
      element('p', '目标顺序　' + (service.after.join(' → ') || '无')),
      element('p', '纳入分析　' + caseList(service.affectedProviders), 'path'));
    block.append(panel);
  }
}

function dispatchEvidence(item) {
  const block = element('div', null, 'dispatch');
  block.append(element('p', (item.basis === 'FIXES' ? '由失败转为通过　' : '新增失败　') + caseList(item.relevant)));
  const table = element('table');
  const head = table.createTHead().insertRow();
  const columns = item.basis === 'FIXES' ? ['用例', '预期', '基线', '目标'] : ['用例', '预期（分）', '基线（分）', '目标（分）'];
  for (const title of columns) head.append(element('th', title));
  const body = table.createTBody();
  for (const o of item.observations) {
    const row = body.insertRow();
    row.append(element('td', o.id), element('td', o.expected),
      element('td', o.before, o.before === o.expected ? '' : 'FAIL'),
      element('td', o.after, o.after === o.expected ? '' : 'FAIL'));
  }
  const wrap = element('div', null, 'scroll-table');
  wrap.append(table);
  block.append(wrap);
  if (item.basis === 'FIXES') {
    block.append(element('p', '每对提交运行 6 个独立编写的检查。两侧均失败的检查不计入修复集合。'));
    if (item.upstreamWarning) block.append(element('p', item.upstreamWarning, 'mismatch'));
    if (item.upstream) {
      const { suite, method, source, runs: [before, after] } = item.upstream;
      const proof = element('details', null, 'upstream-proof');
      proof.append(element('summary', '上游 JUnit 复验 · 每侧 ' + before.started + ' 次 · 失败 ' + before.failed + ' → ' + after.failed),
        element('p', source === 'REFERENCE' ? '来源为仓库参考数据，本批次尚无本机复验摘要。' : '本机复验批次 ' + source + ' · 已核对原始 XML'),
        element('p', '固定修复版测试代码，分别执行两个版本的生产类。以下结果不计入选测指标。'),
        element('code', suite + '#' + method),
        element('p', '测试标识集合摘要一致 · SHA-256 ' + before.testSetHash),
        element('p', '修复前失败的执行标识'));
      for (const id of before.failedIds) proof.append(element('p', id));
      block.append(proof);
    }
    if (item.warnings) block.append(element('p', '分析诊断及范围外变更共 ' + item.warnings + ' 条，详见原始报告。'));
    return block;
  }
  serviceEvidence(block, item.serviceChanges);
  const paths = element('details');
  paths.append(element('summary', '查看接口候选路径（' + item.paths.length + '）'));
  for (const path of item.paths) {
    paths.append(element('p', names[path.side] + ' · ' + path.id, 'path'));
    for (const edge of path.edges) {
      paths.append(element('code', edge.from + ' → ' + edge.to + '　' + edge.path + ':' + edge.line), element('br'));
    }
  }
  block.append(paths);
  if (item.outsideJavaScope) block.append(element('p', '另有 ' + item.outsideJavaScope +
    ' 个服务配置文件变更未纳入 Java 依赖图。'));
  return block;
}

function renderSample() {
  const item = samples[sample.value];
  if (!item) return;
  const summary = element('section');
  summary.append(element('code', item.baseSha + ' → ' + item.targetSha));
  const measured = Boolean(item.targetRun || item.observations);
  if (item.observations) {
    summary.append(dispatchEvidence(item));
  } else if (item.targetRun) {
    summary.append(element('p', '新增失败　' + caseList(item.relevant) + '　　已修复　' + caseList(item.repaired)));
    for (const [label, id] of [['查看基线运行', item.baseRun], ['查看目标运行', item.targetRun]]) {
      const button = element('button', label);
      button.onclick = () => {
        lab.close();
        byId('search').value = id;
        byId('status').value = '';
        selectedId = id;
        refresh();
      };
      summary.append(button);
    }
  } else {
    summary.append(element('p', '应复测　' + caseList(item.relevant) + '　·　' + item.reason));
    if (item.warnings) summary.append(element('p', '分析报告含 ' + item.warnings + ' 条诊断，请核对原始报告。', 'mismatch'));
  }
  const grid = element('div', null, 'scroll-table');
  const table = element('table');
  grid.append(table);
  const head = table.createTHead().insertRow();
  for (const name of ['策略', '选中数', '召回率', '精确率', '缩减率', '漏选用例']) head.append(element('th', name));
  const body = table.createTBody();
  const detail = element('section');
  for (const r of item.rows) {
    const row = body.insertRow();
    const name = strategies[r.strategy] || r.strategy;
    const button = element('button', name);
    button.onclick = () => {
      for (const b of body.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === button));
      detail.replaceChildren(element('strong', name + ' · 用例明细'),
        element('p', '选中　' + caseList(r.selected)),
        element('p', '漏选　' + caseList(r.missed), r.missed.length ? 'mismatch' : ''),
        element('p', (item.basis === 'FIXES' ? '选中但未由失败转为通过　' : measured ? '选中但未新增失败　' : '标注范围外　') + caseList(r.extra)));
    };
    row.insertCell().append(button);
    row.append(element('td', r.selected.length), element('td', percent(r.recall)),
      element('td', percent(r.precision)), element('td', percent(r.reduction)),
      element('td', caseList(r.missed), r.missed.length ? 'mismatch' : ''));
    if (!detail.childElementCount) button.click();
  }
  metrics.replaceChildren(summary, element('p', '召回率按' + (item.basis === 'FIXES' ? '由失败转为通过的' : measured ? '新增失败' : '应复测') +
    '用例计算。分母为零时显示 —。点击策略查看明细。'), grid, detail);
}

function renderTiming(data) {
  const seconds = ms => (ms / 1000).toFixed(3) + ' 秒';
  const delta = ms => (ms > 0 ? '+' : '') + seconds(ms);
  metrics.replaceChildren(element('h3', '订单回归 · Maven 实测'),
    element('p', '目标提交　' + data.sha),
    element('p', '每组使用独立工作树。计入 Maven 启动、编译和测试，不含基线采集。首次失败以失败进程退出为准。'),
    element('p', '差值为排序后减原计划，负值表示本轮用时减少。两轮仅反映此样例。'));
  for (const row of data.rounds) {
    const block = element('section', null, 'timing-round');
    const first = row.firstStrategy === 'PLAN' ? '原计划' : '排序计划';
    block.append(element('h3', '第 ' + row.round + ' 轮 · 先运行' + first));
    const table = element('table');
    const header = table.createTHead().insertRow();
    for (const label of ['方案', '首次失败', '完整执行']) header.append(element('th', label));
    const body = table.createTBody();
    for (const values of [['原计划', seconds(row.originalFirstMs), seconds(row.originalTotalMs)],
      ['排序后', seconds(row.scheduledFirstMs), seconds(row.scheduledTotalMs)],
      ['差值', delta(row.firstDeltaMs), delta(row.totalDeltaMs)]]) {
      const tr = body.insertRow();
      for (const value of values) tr.insertCell().textContent = value;
    }
    block.append(table);
    for (const [name, trial] of [['原计划', row.original], ['排序后', row.scheduled]]) {
      const link = element('button', '查看' + name + '运行');
      link.onclick = () => {
        lab.close();
        byId('search').value = trial.runId;
        byId('status').value = '';
        selectedId = trial.runId;
        refresh();
      };
      block.append(element('p', name + ' · 第 ' + trial.firstFailure + ' 条失败　' + trial.order.join(' → ')), link);
    }
    metrics.append(block);
  }
}

async function loadSamples() {
  const request = ++labRequest;
  sample.replaceChildren();
  metrics.textContent = '正在加载实验…';
  try {
    const timing = batch.value.startsWith('order-');
    const replay = batch.value === 'replay-1852';
    const benchmark = batch.value === 'integration-benchmarks';
    sample.parentElement.hidden = timing || replay || benchmark;
    if (benchmark) {
      const results = await query('/api/integration-benchmarks');
      if (request === labRequest) renderBenchmarks(results);
      return;
    }
    if (replay) {
      const evidence = await query('/api/replay/lang-1852');
      if (request === labRequest) renderReplay(evidence);
      return;
    }
    const data = await query((timing ? '/api/timing?' : '/api/experiments?') + new URLSearchParams({ id: batch.value }));
    if (request !== labRequest) return;
    if (timing) return renderTiming(data);
    samples = data;
    sample.replaceChildren(...data.map((s, i) => new Option(s.base + ' → ' + s.target, i)));
    renderSample();
  } catch (error) {
    if (request === labRequest) metrics.textContent = error.message;
  }
}

byId('experiments').onclick = async () => {
  const request = ++labRequest;
  batch.replaceChildren();
  sample.replaceChildren();
  metrics.textContent = '正在读取批次…';
  lab.showModal();
  try {
    const [experiments, timings] = await Promise.all([query('/api/experiments'), query('/api/timing')]);
    const data = [...experiments, ...timings].sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
    if (request !== labRequest) return;

    const labels = { LANG: 'Commons Lang 修复实测', TIMING: '排序耗时实测', JUNIT: 'JUnit 全量执行', LABELED: '人工标注', DISPATCH: '接口调用实验' };
    batch.replaceChildren(...data.map(({ id, time, kind }) => new Option(
      labels[kind] + ' · ' + new Date(time).toLocaleString('zh-CN') + ' · ' + id.slice(-6), id)));
    batch.add(new Option('真实修复回放 · LANG-1852 · 内置样本', 'replay-1852'));
    batch.add(new Option('类集成排序 · Commons Lang 与 Gson', 'integration-benchmarks'));
    await loadSamples();
  } catch (error) {
    if (request === labRequest) metrics.textContent = error.message;
  }
};
byId('lab-close').onclick = () => lab.close();
batch.onchange = loadSamples;
sample.onchange = renderSample;

const catalogDialog = byId('catalog');
const projectChoice = byId('catalog-project');
const caseChoice = byId('catalog-case');
const caseFields = byId('case-form').querySelector('fieldset');
const catalogMessage = byId('catalog-message');
let catalogRequest = 0;
let currentCatalog;

const scanPanel = byId('catalog-discovery');
const scanSha = byId('catalog-sha');
const scanModule = byId('catalog-module');
const resetCatalogPicker = modulePicker(byId('catalog-picker'), projectChoice, scanSha, scanModule, '从测试提交查找模块');
const scanStatus = byId('catalog-scan-status');
const scanChoice = byId('catalog-method');
const scanFilter = byId('catalog-filter');
const useMethod = byId('catalog-use');
let scanRequest = 0;
let scanned;

function resetScan(clearCommits = false) {
  scanRequest++;
  scanned = undefined;
  scanStatus.textContent = '';
  byId('catalog-results').hidden = true;
  byId('catalog-scan').disabled = false;
  scanChoice.replaceChildren();
  scanFilter.value = '';
  if (clearCommits) {
    scanPanel.open = false;
    scanSha.value = '';
    scanModule.value = '';
    resetCatalogPicker();
    byId('catalog-commits').replaceChildren();
  }
}

scanPanel.ontoggle = async () => {
  if (!scanPanel.open || byId('catalog-commits').children.length) return;
  const request = ++scanRequest;
  try {
    const data = await query('/api/revisions?' + new URLSearchParams({ projectId: projectChoice.value }));
    if (request !== scanRequest) return;
    byId('catalog-commits').replaceChildren(...data.map(c => new Option(c.date + ' · ' + c.subject, c.sha)));
    if (!scanSha.value && data.length) scanSha.value = data[0].sha;
  } catch (error) {
    if (request === scanRequest) scanStatus.textContent = error.message;
  }
};
scanSha.oninput = scanModule.oninput = () => resetScan();

function showMethod() {
  const method = scanned?.methods.find(m => m.test === scanChoice.value);
  useMethod.disabled = !method || Boolean(method.caseId && method.caseId !== caseChoice.value);
  const targets = byId('catalog-targets');
  targets.replaceChildren();
  if (method) {
    const kinds = { TYPE: '类型引用', FIELD: '字段引用', STATIC_IMPORT: '静态导入', CALL_SCOPE: '调用目标' };
    targets.append(element('p', method.targets.length
      ? '勾选要追加的关联类。候选来自静态引用，请核对业务含义。' : '未找到直接引用的生产类，请手动填写。'));
    for (const target of method.targets) {
      const label = element('label', null, 'target-hint');
      const box = element('input');
      box.type = 'checkbox';
      box.disabled = useMethod.disabled;
      box.value = target.type;
      label.append(box, target.type, element('small', kinds[target.kind] + ' · 测试第 ' + target.testLine +
        ' 行 → ' + target.path + ':' + target.declarationLine));
      if (target.via?.length) {
        const path = target.via.map(hop => hop.caller + '（第 ' + hop.line + ' 行）');
        path.push(target.via.at(-1).callee);
        const cross = target.via.some(hop => hop.calleePath !== method.path || (hop.calleeType && hop.calleeType !== method.test.split('#')[0]));
        if (cross) {
          for (const hop of target.via) {
            label.append(element('small', hop.callerPath + ':' + hop.line + ' · ' + hop.caller +
              ' → ' + hop.calleeType + '#' + hop.callee));
          }
          label.append(element('small', '引用位置　' + target.via.at(-1).calleePath + ':' + target.testLine));
        } else label.append(element('small', '同类辅助调用　' + path.join(' → ')));
      }
      targets.append(label);
    }
  }
  byId('catalog-location').textContent = method ? method.framework + ' · ' + method.path + ':' + method.line : '';
}
const batchRows = byId('batch-rows');
const batchSave = byId('batch-save');
function batchSelection() {
  return [...batchRows.querySelectorAll('input:checked')].map(box => box.value);
}
batchRows.onchange = () => {
  const count = batchSelection().length;
  batchSave.disabled = !count || count > 100;
  batchSave.textContent = '保存所选用例（' + count + ' / 100）';
};
batchSave.onclick = async () => {
  const tests = batchSelection();
  if (!scanned || !tests.length || tests.length > 100) return;
  const request = ++catalogRequest;
  caseFields.disabled = projectChoice.disabled = caseChoice.disabled = true;
  scanStatus.textContent = '正在复核提交并保存…';
  try {
    const data = await submit('catalog-import', { projectId: projectChoice.value,
      sha: scanned.sha, module: scanned.module, scanId: scanned.scanId, token: scanned.token, tests });
    if (request !== catalogRequest) return;
    const selected = caseChoice.value;
    currentCatalog = data;
    resetScan();
    for (const c of data.catalog.cases) {
      if (tests.includes(c.junit)) caseChoice.add(new Option(c.id + ' · ' + c.title + ' · v1', c.id));
    }
    caseChoice.value = selected;
    catalogMessage.textContent = '目录版本 ' + data.version + ' · 已新增 ' + tests.length + ' 条用例，当前表单未提交。';
  } catch (error) {
    if (request === catalogRequest) scanStatus.textContent = error.message;
  } finally {
    if (request === catalogRequest) caseFields.disabled = projectChoice.disabled = caseChoice.disabled = false;
  }
};

function filterMethods() {
  if (!scanned) return;
  const needle = scanFilter.value.trim().toLowerCase();
  batchRows.replaceChildren();
  const options = scanned.methods.filter(m => (m.test + ' ' + m.path).toLowerCase().includes(needle)).map(m => {
    if (m.proposal) {
      const label = element('label', null, 'target-hint');
      const box = element('input');
      box.type = 'checkbox';
      box.value = m.test;
      label.append(box, m.test, element('small', m.proposal.id + ' · ' + m.proposal.types.join('、')));
      batchRows.append(label);
    }
    const option = new Option(m.test + (m.caseId ? ' · ' + m.caseId : ''), m.test);
    option.disabled = Boolean(m.caseId && m.caseId !== caseChoice.value);
    return option;
  });
  if (!batchRows.children.length) batchRows.append(element('p', '没有符合条件的方法。'));
  batchRows.onchange();
  scanChoice.replaceChildren(new Option(options.length ? '请选择方法' : '没有匹配的方法', ''), ...options);
  showMethod();
}
scanChoice.onchange = showMethod;
scanFilter.oninput = filterMethods;
useMethod.onclick = () => {
  if (useMethod.disabled || !scanned || scanned.token !== currentCatalog.token) return;
  byId('case-junit').value = scanChoice.value;
  const checked = byId('catalog-targets').querySelectorAll('input:checked');
  if (checked.length) {
    const types = new Set(byId('case-types').value.split(/\r?\n/).map(t => t.trim()).filter(Boolean));
    for (const box of checked) types.add(box.value);
    byId('case-types').value = [...types].join('\n');
  }
  catalogMessage.textContent = '方法已填入，保存用例后生效。';
};
byId('catalog-scan').onclick = async () => {
  resetScan();
  const request = scanRequest;
  const sha = scanSha.value.trim();
  if (!/^[a-f0-9]{40}$/.test(sha)) {
    scanStatus.textContent = '请选择或输入完整提交 SHA。';
    return;
  }
  byId('catalog-scan').disabled = true;
  scanStatus.textContent = '正在读取提交中的测试方法…';
  try {
    const data = await query('/api/catalog-tests?' + new URLSearchParams({ projectId: projectChoice.value, sha, module: scanModule.value.trim() }));
    if (request !== scanRequest) return;
    if (data.token !== currentCatalog.token) throw Error('目录已变化，请重新打开用例管理。');
    scanned = data;
    scanStatus.textContent = (data.module ? data.module + '/' : '') + 'src/test/java · 发现 ' + data.methods.length + ' 个唯一方法，' + data.unresolved.length + ' 条绑定需要复核。';
    byId('catalog-issues').replaceChildren(
      ...data.unresolved.map(m => element('p', m.caseId + ' · ' + m.test +
        (m.reason === 'AMBIGUOUS' ? ' · 存在同名声明' : ' · 未发现该方法'))),
      ...data.ambiguous.map(test => element('p', '已排除重复方法 ' + test)),
      ...data.warnings.map(w => element('p', w)));
    byId('catalog-results').hidden = false;
    filterMethods();
  } catch (error) {
    if (request === scanRequest) scanStatus.textContent = error.message;
  } finally {
    if (request === scanRequest) byId('catalog-scan').disabled = false;
  }
};

function populateCase() {
  filterMethods();
  const item = currentCatalog.catalog.cases.find(c => c.id === caseChoice.value);
  byId('case-id').value = item?.id ?? '';
  byId('case-id').readOnly = Boolean(item);
  byId('case-title').value = item?.title ?? '';
  byId('case-junit').value = item?.junit ?? '';
  byId('case-types').value = item?.types.join('\n') ?? '';
  catalogMessage.textContent = '目录版本 ' + currentCatalog.version + ' · ' +
    (item ? '当前修订 ' + item.revision : '新增用例');
}

function displayCatalog(data, selected) {
  resetScan();
  currentCatalog = data;
  caseChoice.replaceChildren(new Option('＋ 新增用例', ''), ...data.catalog.cases.map(c =>
    new Option(c.id + ' · ' + c.title + ' · v' + c.revision, c.id)));
  caseChoice.value = selected ?? data.catalog.cases[0]?.id ?? '';
  caseFields.disabled = false;
  populateCase();
}

async function loadCatalog() {
  resetScan(true);
  const request = ++catalogRequest;
  caseFields.disabled = true;
  caseChoice.replaceChildren();
  byId('case-form').reset();
  catalogMessage.textContent = '正在读取用例…';
  try {
    const data = await query('/api/catalog?' + new URLSearchParams({ projectId: projectChoice.value }));
    if (request === catalogRequest) displayCatalog(data);
  } catch (error) {
    if (request === catalogRequest) catalogMessage.textContent = error.message;
  }
}

byId('catalog-open').onclick = async () => {
  resetScan(true);
  const request = ++catalogRequest;
  projectChoice.disabled = caseChoice.disabled = false;
  projectChoice.replaceChildren();
  caseChoice.replaceChildren();
  caseFields.disabled = true;
  byId('case-form').reset();
  catalogMessage.textContent = '正在读取项目…';
  catalogDialog.showModal();
  try {
    const projects = await query('/api/projects');
    if (request !== catalogRequest) return;
    projectChoice.replaceChildren(...projects.map(id => new Option(id, id)));
    if (projects.length) await loadCatalog();
    else catalogMessage.textContent = '请在工作台根目录运行 npm run project:add -- 项目编号 "本地仓库路径"，再重新打开此窗口。';
  } catch (error) {
    if (request === catalogRequest) catalogMessage.textContent = error.message;
  }
};
byId('catalog-close').onclick = () => catalogDialog.close();
projectChoice.onchange = loadCatalog;
caseChoice.onchange = populateCase;
byId('case-form').onsubmit = async event => {
  event.preventDefault();
  const request = ++catalogRequest;
  const id = byId('case-id').value.trim();
  const revision = currentCatalog.catalog.cases.find(c => c.id === caseChoice.value)?.revision ?? 0;
  caseFields.disabled = projectChoice.disabled = caseChoice.disabled = true;
  catalogMessage.textContent = '正在保存…';
  try {
    const data = await submit('catalog', { projectId: projectChoice.value, id, revision,
      junit: byId('case-junit').value.trim() || null,
      token: currentCatalog.token, title: byId('case-title').value,
      types: byId('case-types').value.split(/\r?\n/).map(t => t.trim()).filter(Boolean) });
    if (request === catalogRequest) {
      displayCatalog(data, id);
      catalogMessage.textContent += ' · 已保存';
    }
  } catch (error) {
    if (request === catalogRequest) catalogMessage.textContent = error.message;
  } finally {
    if (request === catalogRequest) caseFields.disabled = projectChoice.disabled = caseChoice.disabled = false;
  }
};

function showIntegrationChanges(body, diff) {
  const { base, target } = diff;
  body.replaceChildren(element('code', base.sha + ' → ' + target.sha),
    element('p', '循环组 ' + base.cycles + ' → ' + target.cycles + ' · 循环内类型 ' + base.cyclicTypes +
      ' → ' + target.cyclicTypes + ' · 待处理依赖 ' + base.cost + ' → ' + target.cost),
    element('p', '按全限定名匹配。组内顺序变化不计入成员变化。依赖按有向类对匹配，保留一处引用位置。图中的差异也可能来自类型改名或解析失败。'));
  if (base.diagnostics || target.diagnostics) body.append(element('p', '分析诊断　基线 ' + base.diagnostics +
    ' 条，目标 ' + target.diagnostics + ' 条。请切换版本核对可能遗漏的依赖。', 'mismatch'));
  function section(title, items, format) {
    if (!items.length) return;
    const block = element('details');
    block.append(element('summary', title + '（' + items.length + '）'));
    const rows = element('ul');
    for (const item of items) rows.append(element('li', format(item)));
    block.append(rows);
    body.append(block);
  }
  const describe = other => item => item.type + (item.presentOnBothSides ? ' · 两版均有此类型' : ' · ' + other + '未识别此类型');
  const edge = e => e.from + ' → ' + e.to + ' · ' + e.kind + ' · ' + e.path + ':' + e.line;
  section('进入循环', diff.entered, describe('基线'));
  section('退出循环', diff.exited, describe('目标'));
  section('目标版特有的循环组', diff.currentGroups, g => g.join('、'));
  section('基线版特有的循环组', diff.previousGroups, g => g.join('、'));
  const position = side => side.fromRank + ' → ' + side.toRank + ' · ' + side.kind + ' · ' + side.path + ':' + side.line;
  const explain = e => e.cause === 'ORDER_REVERSED'
    ? e.from + ' → ' + e.to + ' · 相对顺序反转 · 基线序号 ' + position(e.before) + ' · 目标序号 ' + position(e.after)
    : edge(e) + (e.cause === 'TARGET_ONLY' ? ' · 仅目标图识别' : ' · 仅基线图识别');
  section('新增待处理依赖', diff.newlyPending, explain);
  section('不再待处理的依赖', diff.noLongerPending, explain);
  section('仅目标图识别的依赖', diff.addedLinks, edge);
  section('仅基线图识别的依赖', diff.removedLinks, edge);
  if (!body.querySelector('details')) body.append(element('p', '循环组成员、依赖类对和待处理状态均未变化。'));
}

function classOrderPanel({ projectId, baseSha, targetSha, module = '' }) {
  const panel = element('details', null, 'class-order');
  const version = element('select');
  version.setAttribute('aria-label', '集成排序版本');
  version.add(new Option('目标版 · ' + targetSha.slice(0, 10), targetSha));
  version.add(new Option('基线版 · ' + baseSha.slice(0, 10), baseSha));
  const body = element('div');
  body.setAttribute('aria-live', 'polite');
  const directory = element('input');
  directory.placeholder = '模块目录，留空使用仓库根目录';
  directory.maxLength = 256;
  directory.setAttribute('aria-label', '集成排序模块目录');
  const apply = element('button', '应用模块');
  apply.type = 'button';
  directory.value = module;
  let request = 0;
  apply.onclick = () => {
    module = directory.value.trim();
    showOrder();
  };
  directory.onkeydown = event => {
    if (event.key === 'Enter') { event.preventDefault(); apply.click(); }
  };
  panel.append(element('summary', '类集成测试排序'), version, directory, apply, body);
  version.add(new Option('对比两版循环依赖', 'compare'));
  const cache = new Map();
  function load(sha, module) {
    const key = JSON.stringify([sha, module]);
    if (!cache.has(key)) cache.set(key, query('/api/class-order?' + new URLSearchParams({ projectId, sha, module }))
      .catch(error => { cache.delete(key); throw error; }));
    return cache.get(key);
  }
  async function showOrder() {
    const sha = version.value;
    const id = ++request;
    const scope = module;
    const caption = element('p', '分析目录 · ' + (scope ? scope + '/' : '') + 'src/main/java');
    body.textContent = '正在读取生产类依赖图…';
    try {
      if (sha === 'compare') {
        const before = await load(baseSha, scope);
        if (id !== request) return;
        const after = await load(targetSha, scope);
        if (id === request) {
          showIntegrationChanges(body, compareIntegration(before, after));
          body.prepend(caption);
        }
        return;
      }
      const data = await load(sha, scope);
      if (id !== request) return;
      const filter = element('input');
      filter.type = 'search';
      filter.placeholder = '按类名筛选，保留所在组';
      filter.setAttribute('aria-label', '筛选集成组');
      filter.onkeydown = event => { if (event.key === 'Enter') event.preventDefault(); };
      const mode = element('select');
      mode.setAttribute('aria-label', '集成组范围');
      mode.add(new Option('全部集成组', 'all'));
      mode.add(new Option('仅循环依赖组', 'cycles'));
      const list = element('div');
      const labels = { SINGLE: '独立成组', EXACT: '精确排序', GREEDY: '贪心排序', LEXICAL: '字典序', INSERTION: '插入优化', REDUCED_EXACT: '消去双向依赖后精确排序' };
      const pending = new Map();
      for (const edge of data.pending) {
        if (!pending.has(edge.from)) pending.set(edge.from, []);
        pending.get(edge.from).push(edge);
      }
      function draw() {
        const term = filter.value.trim().toLowerCase();
        list.replaceChildren();
        let position = 1;
        for (const [index, group] of data.groups.entries()) {
          const first = position;
          position += group.order.length;
          if (mode.value === 'cycles' && group.order.length === 1) continue;
          if (!group.order.some(t => t.toLowerCase().includes(term))) continue;
          const row = element('details');
          const edges = group.order.flatMap(t => pending.get(t) ?? []);
          row.append(element('summary', '第 ' + (index + 1) + ' 组 · ' + labels[group.algorithm] + ' · ' +
            group.order.length + ' 个类型 · 待处理 ' + edges.length + ' 条 · ' + group.order[0]));
          if (group.seed) row.append(element('p', '优化前较优顺序 ' + group.previousCost + ' 条 → 当前 ' +
            group.insertionCost + ' 条（插入优化） · 起点为' + labels[group.seed] + ' · 移动 ' + group.moves + ' 次 · ' +
            (group.converged ? '单类移动已无法继续改善' : '达到搜索轮数限制')));
          if (group.seed) row.append(element('p', '双向依赖固定成本 ' + group.reciprocal +
            ' · 剩余循环组 ' + (group.blocks.map(b => b.size + ' 个类型' + (b.exact ? '（精确）' : '（仅下界）')).join('、') || '无') +
            ' · 本组下界 ' + group.lowerBound + ' · 最终成本 ' + group.final));
          const types = element('ol');
          types.start = first;
          for (const type of group.order) types.append(element('li', type));
          row.append(types);
          for (const e of edges) {
            const cycle = element('details', null, 'cycle-path');
            cycle.append(element('summary', e.from + ' → ' + e.to + ' · ' + e.kind + ' · ' + e.path + ':' + e.line));
            const route = [e.from, e.to, ...e.returnPath.map(step => step.to)];
            cycle.append(element('p', '最短闭环（' + (route.length - 1) + ' 条边）　' + route.join(' → ')));
            for (const step of e.returnPath) {
              cycle.append(element('p', step.from + ' → ' + step.to + ' · ' + step.kind + ' · ' + step.path + ':' + step.line));
            }
            row.append(cycle);
          }
          row.open = Boolean(term);
          list.append(row);
        }
        if (!list.children.length) list.append(element('p', '没有匹配的集成组。'));
      }
      filter.oninput = mode.onchange = draw;
      body.replaceChildren(caption, element('code', data.sha), element('p', data.classes + ' 个类型 · ' + data.dependencies +
        ' 条依赖 · ' + data.cycles + ' 个循环组'), element('p', '指向后续类型的依赖　字典序 ' + data.lexicalCost +
        ' → 初始排序 ' + data.previousCost + ' → 插入优化 ' + data.insertionCost + ' → 集成顺序 ' + data.cost + '。仅供类集成规划，不改变用例执行顺序。'));
      body.append(element('p', '静态图成本下界 ' + data.lowerBound + (data.gap === 0
        ? ' · 当前顺序达到下界' : ' · 与下界相差 ' + data.gap + ' 条，尚未证明最优')));
      if (data.diagnostics.length) {
        const warnings = element('details');
        warnings.append(element('summary', '分析诊断 ' + data.diagnostics.length + ' 条，依赖图可能不完整'));
        for (const message of data.diagnostics) warnings.append(element('p', message));
        body.append(warnings);
      }
      body.append(filter, mode, list);
      draw();
    } catch (error) {
      if (id === request) body.textContent = error.message;
    }
  }
  panel.ontoggle = () => { if (panel.open) showOrder(); };
  version.onchange = showOrder;
  return panel;
}

function renderReview(result) {
  draft = result.draft;
  const { baseSha, targetSha, changes, unboundTypes, diagnostics } = result.analysis;
  const summary = element('div');
  if (result.analysis.module) summary.append(element('p', '计划模块 · ' + result.analysis.module));
  if (draft.schedule) summary.append(schedulePanel(draft.schedule, draft.planId));
  summary.append(element('code', baseSha.slice(0, 10) + ' → ' + targetSha.slice(0, 10)),
    element('p', '变更类型 ' + changes.length + ' 个　' + changes.map(change => change.type).join('、')));
  if (unboundTypes.length) summary.append(element('p', '未直接绑定用例　' + unboundTypes.join('、')));
  serviceEvidence(summary, result.analysis.serviceChanges);
  for (const read of result.analysis.resourceChanges ?? []) {
    summary.append(element('p', (read.side === 'BASE' ? '基线' : '目标') + '资源读取 · ' + read.resource +
      ' → ' + read.type + ' · ' + read.path + ':' + read.line));
  }
  summary.append(methodPanel(changes, true));
  if (result.analysis.projectId) summary.append(classOrderPanel(result.analysis));
  const issues = [...diagnostics.base, ...diagnostics.target];
  if (issues.length || diagnostics.outsideJavaScope.length) {
    summary.append(element('p', '解析诊断 ' + issues.length + ' 条，范围外文件 ' +
      diagnostics.outsideJavaScope.length + ' 个，请复核测试范围。', 'mismatch'));
  }
  const diffs = (result.analysis.analysisId ? result.analysis.files : []).map((file, index) => diffPanel(result.analysis.analysisId, file, index, result.analysis.module));
  byId('choices').replaceChildren(summary, ...diffs, ...draft.items.map(choice));
  byId('review').hidden = false;
  feedback.textContent = draft.items.some(i => i.selected !== i.recommended)
    ? '已恢复草稿中的调整，请核对理由后确认。' : '已勾选推荐用例，可调整后确认。';
}

byId('discover-junit').onclick = () => perform('正在读取两版测试源码…', async () => {
  const panel = byId('junit-methods');
  panel.replaceChildren();
  const data = await query('/api/junit?' + new URLSearchParams({ planId: confirmed.planId }));
  feedback.textContent = '目标版本发现 ' + data.methods.length + ' 个候选方法';
  panel.append(element('p', '基线　' + data.baseSha), element('p', '目标　' + data.targetSha));
  for (const warning of data.warnings) panel.append(element('p', warning, 'mismatch'));
  if (!data.methods.length || !data.cases.length) {
    panel.append(element('p', '没有可绑定的候选方法或入选用例。请检查 src/test/java 和已确认计划。'));
    return;
  }
  const fields = data.cases.map(({ caseId, title, revision, requiredTest }) => {
    const label = element('label', caseId + ' · ' + title);
    const select = element('select');
    select.append(new Option('请选择方法', ''));
    for (const method of data.methods) {
      if (requiredTest && requiredTest !== method.test) continue;
      select.append(new Option(method.test, method.test));
    }
    if (requiredTest) {
      select.value = requiredTest;
      select.disabled = true;
    }
    const info = element('small');
    label.append(select, info);
    panel.append(label);
    const routes = element('div');
    panel.append(routes);
    return { caseId, revision, select, info, requiredTest, routes };
  });
  const notice = element('p');
  const commands = element('div', null, 'maven-commands');
  const frozen = fields.every(field => field.requiredTest);
  const filename = 'methods-' + data.planId.slice(0, 12) + '.json';
  const save = element('button', '下载方法绑定 JSON');
  save.type = 'button';
  function validate() {
    const used = new Set();
    for (const { select, info, requiredTest, routes } of fields) {
      const method = data.methods.find(m => m.test === select.value);
      info.textContent = method ? method.framework + ' · ' + method.path + ':' + method.line +
        (method.inBaseline ? ' · ' + (exclusions[method.sourceCheck] ?? '方法与共享源码摘要一致') : ' · 基线未发现同名方法') +
        (method.changedDependencies.length ? ' · ' + method.changedDependencies.join('、') : '')
        : requiredTest ? '未找到计划指定的方法 ' + requiredTest : '';
      if (routes.dataset.method !== select.value) {
        routes.replaceChildren();
        if (method) {
          routes.append(junitPatch(data.planId, method.test), dependencyRoutes(method, data.planId));
        }
        routes.dataset.method = select.value;
      }
      if (method) used.add(method.test);
    }
    save.disabled = used.size !== fields.length;
    commands.replaceChildren();
    notice.textContent = save.disabled ? '请为每条用例选择不同的方法。'
      : frozen ? '计划已固定全部方法，可直接运行。' : '请下载绑定文件，放到工作台根目录并保留文件名 ' + filename;
    if (save.disabled) return;
    const prefix = 'npm run maven:plan -- ' + data.planId + (frozen ? '' : ' ./' + filename);
    const execute = prefix + ' --execute ' + data.targetSha;
    commands.append(element('p', '在工作台根目录运行。Maven 将执行提交中的插件和测试，请先核实代码来源。目标运行方式任选其一。'),
      element('small', '普通回归'), element('pre', execute),
      element('small', '逐例采集 JaCoCo 覆盖率'), element('pre', execute + ' --coverage'));
    const missing = fields.filter(f => !data.methods.find(m => m.test === f.select.value)?.inBaseline);
    if (missing.length) {
      commands.append(element('p', '基线缺少唯一同名方法，无法对全部用例采集基线覆盖率。请检查 ' +
        missing.map(f => f.caseId).join('、'), 'mismatch'));
    } else if (data.baseSha !== data.targetSha) {
      commands.append(element('small', '如需按基线覆盖率排序，请先执行基线采集'),
        element('pre', prefix + ' --baseline ' + data.baseSha));
    }
  }
  for (const field of fields) field.select.onchange = validate;
  save.onclick = () => {
    const rows = fields.map(({ caseId, revision, select }) => ({ caseId, revision, test: select.value }));
    const url = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }));
    const link = element('a');
    link.download = filename;
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  panel.append(notice, save, commands);
  validate();
});

function renderConfirmed(plan) {
  confirmed = { ...plan, requestId: crypto.randomUUID() };
  byId('confirm').hidden = true;
  byId('save-review').hidden = true;
  feedback.textContent = '已确认计划　' + plan.planId;
  byId('junit-panel').hidden = false;
  byId('import-panel').hidden = false;
  byId('isolated-panel').hidden = false;
  byId('schedule-panel').hidden = false;
  byId('import-target').textContent = plan.targetSha;
  const { registered, unsupported, canRun } = plan.options;
  byId('execute').hidden = !canRun;
  if (!registered) feedback.append(element('p', '目标提交未登记为订单样例，可导入外部测试结果。'));
  if (unsupported.length) feedback.append(element('p', '内置执行器不支持以下用例，请导入外部报告。' +
    unsupported.map(c => c.caseId + ' v' + c.revision).join('、')));
}

const archive = byId('archive');
const archiveList = byId('archive-list');
const archiveInfo = byId('archive-info');
const archiveFilter = byId('archive-filter');
let archiveRequest = 0;
let pageOffset = 0;
let filters = {};
const pageSize = 10;

function displaySnapshot(plan) {
  clearReview();
  byId('compare').hidden = true;
  renderReview({ draft: plan, analysis: plan.analysis });
  const { projectId, catalogVersion } = plan.analysis;
  const identifier = element('code', plan.planId);
  identifier.dataset.draftId = '';
  byId('choices').prepend(element('p', (projectId || '本地归档') + ' · 用例目录版本 ' +
    (catalogVersion ?? '未记录')), identifier);
  byId('choices').disabled = plan.status === 'CONFIRMED';
  if (plan.status === 'CONFIRMED') renderConfirmed(plan);
}

async function readPairs(prefix) {
  const manifest = byId(prefix + '-manifest').files[0];
  if (manifest.size > 512000) throw Error('清单过大');
  const { sha, pairs, planId, executionId } = JSON.parse(await manifest.text());
  if (!Array.isArray(pairs) || !pairs.length || pairs.length > 100) throw Error('清单应包含 1 至 100 组报告');
  const files = [...byId(prefix + '-files').files];
  if (files.reduce((n, file) => n + file.size, 0) > 8388608) throw Error('报告总大小超过 8 MiB');
  const byName = new Map(files.map(file => [file.name, file]));
  if (byName.size !== files.length) throw Error('报告文件名重复');
  function take(path) {
    const name = String(path).split(/[\\/]/).at(-1);
    const file = byName.get(name);
    if (!file?.size) throw Error('报告缺失、为空或重复使用　' + name);
    byName.delete(name);
    return encodeReport(file);
  }
  const data = { planId: confirmed.planId, sha, pairs: [] };
  if (prefix === 'isolated') {
    if (planId !== confirmed.planId || sha !== confirmed.targetSha) throw Error('清单与当前计划或目标提交不符');
    data.executionId = executionId;
  }
  for (const { caseId, revision, test, junit, jacoco } of pairs) {
    data.pairs.push({ caseId, revision, test, junit: await take(junit), jacoco: await take(jacoco) });
  }
  if (byName.size) throw Error('请移除清单外的报告　' + [...byName.keys()].join('、'));
  return data;
}

const isolatedPreview = byId('isolated-preview');
byId('isolated-form').onchange = () => isolatedPreview.replaceChildren();
byId('isolated-form').onsubmit = event => {
  event.preventDefault();
  if (!confirmed) return;
  isolatedPreview.replaceChildren();
  perform('正在核对逐用例报告…', async () => {
    const data = await readPairs('isolated');
    const result = await submit('isolated', { ...data, preview: true });
    isolatedPreview.append(element('p', '目标提交　' + data.sha), element('p', '构建编号　' + data.executionId));
    const list = element('ul');
    for (const item of result.cases) {
      const record = result.tests.find(t => t.caseId === item.caseId);
      list.append(element('li', item.caseId + '　' + (record
        ? names[record.status] + '　变更行 ' + record.coverage.hit + '/' + record.coverage.total + '　' + record.test
        : '未提供报告')));
    }
    const save = element('button', '确认导入逐用例报告');
    save.type = 'button';
    save.onclick = () => perform('正在导入…', async () => {
      await openResult(await submit('isolated', { ...data, preview: false }));
    });
    isolatedPreview.append(list, save);
    feedback.textContent = '已核对 ' + result.tests.length + '/' + result.cases.length + ' 条用例，请确认报告来源。';
  });
};

const preview = byId('schedule-preview');
byId('schedule-form').onchange = () => preview.replaceChildren();
byId('schedule-form').onsubmit = event => {
  event.preventDefault();
  if (!confirmed) return;
  preview.replaceChildren();
  perform('正在核对基线和用例修订…', async () => {
    const data = await readPairs('baseline');
    const result = await submit('schedule', data);
    preview.append(element('p', '基线提交　' + result.baseSha),
      element('p', '请核对基线报告归属。保存会生成独立计划，原计划保持不变。'));
    const labels = { PLAN: '原计划', TOTAL: '总覆盖行优先', ADDITIONAL: '新增覆盖行优先' };
    for (const { strategy, steps } of result.orders) {
      const block = element('section');
      block.append(element('strong', labels[strategy]));
      const list = element('ol');
      for (const step of steps) list.append(element('li', step.caseId + '　新增 ' + step.added +
        ' 行，累计 ' + step.cumulative + '/' + result.totalLines));
      block.append(list);
      if (strategy !== 'PLAN') {
        const save = element('button', '保存为' + labels[strategy] + '计划');
        save.type = 'button';
        save.onclick = () => perform('正在保存排序…', async () => {
          const saved = await submit('schedule', { ...data, token: result.token, strategy });
          const plan = await query('/api/plan?' + new URLSearchParams(saved));
          displaySnapshot(plan);
          byId('choices').querySelector('.schedule').open = true;
          workflow.scrollTop = 0;
        });
        block.append(save);
      }
      preview.append(block);
    }
    feedback.textContent = '已生成排序预览，请选择策略。';
  });
};

async function reopenPlan(planId) {
  const request = ++archiveRequest;
  archiveInfo.textContent = '正在核对计划…';
  try {
    const plan = await query('/api/plan?' + new URLSearchParams({ planId }));
    if (request !== archiveRequest || !archive.open) return;
    displaySnapshot(plan);
    archive.close();
    workflow.showModal();
    workflow.scrollTop = 0;
  } catch (error) {
    archiveInfo.textContent = error.message;
  }
}

async function listPlans(offset) {
  const request = ++archiveRequest;
  archiveList.replaceChildren();
  archiveInfo.textContent = '正在读取计划…';
  byId('archive-prev').disabled = byId('archive-next').disabled = true;
  try {
    const data = await query('/api/plans?' + new URLSearchParams({ ...filters, offset, limit: pageSize }));
    if (request !== archiveRequest) return;
    pageOffset = offset;
    archiveInfo.textContent = (data.total ? '第 ' + (offset + 1) + '–' + (offset + data.plans.length) +
      ' 条，共 ' + data.total + ' 条' : '没有匹配的计划') +
      (data.warnings.length ? ' · 无法读取 ' + data.warnings.length + ' 条' : '');
    for (const p of data.plans) {
      const button = element('button');
      button.dataset.id = p.planId;
      const state = p.status === 'CONFIRMED' ? '已确认' : p.originalDraftId ? '已调整草稿' : '原始草稿';
      button.append(element('strong', (p.projectId || '本地归档') + ' · ' +
        state + ' · 已选 ' + p.selected + '/' + p.total),
        element('small', (p.baseSha || '').slice(0, 10) + ' → ' + p.targetSha.slice(0, 10) +
        '　' + new Date(p.savedAt).toLocaleString('zh-CN')), element('code', p.planId));
      button.onclick = () => reopenPlan(p.planId);
      archiveList.append(button);
    }
    archiveList.scrollTop = 0;
    byId('archive-prev').disabled = !offset;
    byId('archive-next').disabled = offset + pageSize >= data.total;
  } catch (error) {
    if (request === archiveRequest) archiveInfo.textContent = error.message;
  }
}

archiveFilter.onsubmit = event => {
  event.preventDefault();
  filters = { search: archiveFilter.querySelector('input').value, status: archiveFilter.querySelector('select').value };
  listPlans(0);
};
byId('plans-open').onclick = () => {
  archive.showModal();
  archiveFilter.requestSubmit();
};
byId('archive-close').onclick = () => archive.close();
byId('archive-prev').onclick = () => listPlans(pageOffset - pageSize);
byId('archive-next').onclick = () => listPlans(pageOffset + pageSize);

function renderReplay({ issue, runs, methods, suite, matrix }) {
  const heading = element('h3', issue + ' · 空字段名校验');
  const source = element('a', '查看上游修复 ↗');
  source.href = 'https://github.com/apache/commons-lang/commit/' + runs[1].sha;
  source.target = '_blank';
  source.rel = 'noopener noreferrer';
  const note = element('p', suite + ' · ' + runs.map(r => r.sha.slice(0, 10)).join(' → ') + '　');
  const download = element('a', '下载完整离线报告');
  download.href = '/api/replay/lang-1852.html';
  download.download = 'LANG-1852.html';
  note.append(source, '　', download);
  const group = element('select');
  group.setAttribute('aria-label', '测试方法来源');
  group.add(new Option('全部修复版方法', 'all'));
  group.add(new Option('基线已有同名方法', 'old'));
  group.add(new Option('修复提交新增方法', 'added'));
  const strategyChoice = element('select');
  strategyChoice.setAttribute('aria-label', '明细推荐策略');
  for (const key of ['dual3', 'file', 'full']) strategyChoice.add(new Option('明细 · ' + strategies[key], key));
  const filter = element('select');
  filter.setAttribute('aria-label', '查看方法范围');
  for (const [key, label] of Object.entries({ failed: '失败转通过', selected: '策略入选', excluded: '策略未选', all: '全部方法' })) {
    filter.add(new Option(label, key));
  }
  const chart = element('div', null, 'repair-chart');
  const details = element('div', null, 'repair-details');
  const controls = element('div', null, 'selectors');
  controls.append(group, strategyChoice, filter);
  const legend = element('p', '橙色为入选且失败转通过，青色为入选且两版通过，灰色为未选。');
  const caveat = element('p', '使用修复版测试分别验证两版生产代码。6 个失败方法均为修复时新增。文件映射与双版本策略的选择相同。', 'mismatch');
  const table = element('table', null, 'replay-matrix');
  table.append(element('caption', '完整测试对照 · 失败数 / 执行数'));
  const head = table.createTHead().insertRow();
  for (const label of ['测试源码', '修复前代码', '修复后代码']) head.append(element('th', label));
  const body = table.createTBody();
  for (const [index, pair] of matrix.entries()) {
    const row = body.insertRow();
    const title = element('th', index ? '修复版' : '基线版');
    title.scope = 'row';
    row.append(title);
    for (const run of pair.runs) {
      row.append(element('td', run.failed + ' / ' + run.started, run.failed ? 'has-failures' : 'all-passed'));
    }
  }
  const conclusion = element('p', '基线版测试在两版代码上均通过，未暴露空字段名问题。下方筛选仅作用于修复版测试的策略分析。');
  metrics.replaceChildren(heading, note, table, conclusion, caveat, controls, chart, legend, details);
  function draw() {
    const { total, fixes, rows, metrics: scores } = replayView(methods, { cohort: group.value, strategy: strategyChoice.value, filter: filter.value });
    chart.replaceChildren(element('strong', total + ' 个方法 · 修复前失败 ' + fixes + ' · 修复后失败 0'));
    for (const { strategy, selected, hits, recall, precision, reduction } of scores) {
      const line = element('div', null, 'repair-line');
      const bar = element('div', null, 'repair-bar');
      bar.setAttribute('aria-hidden', 'true');
      for (const count of [hits, selected - hits]) {
        const part = element('span');
        part.style.width = count / total * 100 + '%';
        bar.append(part);
      }
      line.append(element('b', strategies[strategy]), bar, element('span', selected + ' / ' + total));
      chart.append(line, element('small', '命中 ' + hits + ' · 召回率 ' + percent(recall) +
        ' · 精确率 ' + percent(precision) + ' · 数量减少 ' + percent(reduction)));
    }
    details.replaceChildren(element('strong', '测试明细 · ' + rows.length));
    if (!fixes) details.append(element('p', '这组方法没有失败转通过的记录，召回率无定义。'));
    for (const method of rows) {
      const item = element('div');
      item.append(element('code', method.method), element('small', (method.added ? '新增' : '已有') +
        (method.selected ? ' · 入选' : ' · 未选') + (method.failed ? ' · 失败 → 通过' : ' · 两版通过')));
      details.append(item);
    }
  }
  group.onchange = strategyChoice.onchange = filter.onchange = draw;
  draw();
}

function renderBenchmarks(results) {
  const names = { 'commons-lang': 'Commons Lang', gson: 'Gson · 核心模块' };
  const cards = element('div', null, 'benchmark-cards');
  const project = element('select');
  project.setAttribute('aria-label', '证明环项目');
  for (const result of results) {
    project.add(new Option(names[result.project], result.project));
    const card = element('article');
    card.append(element('h3', names[result.project]),
      element('p', result.classes + ' 个类型 · ' + result.dependencies + ' 条依赖 · ' + result.cyclicGroups + ' 个循环组'));
    for (const [key, label] of [['lexicalCost', '字典序'], ['previousCost', '初始排序'],
      ['insertionCost', '插入优化'], ['cost', '最终排序']]) {
      const row = element('div', null, 'repair-line');
      const track = element('div', null, 'repair-bar');
      const bar = element('span');
      bar.style.width = result[key] / result.lexicalCost * 100 + '%';
      track.append(bar);
      row.append(element('span', label), track, element('b', result[key]));
      card.append(row);
    }
    card.append(element('p', '达到下界 ' + result.lowerBound + ' · 较字典序降低 ' +
      percent(1 - result.cost / result.lexicalCost)), element('small', '提交 ' + result.sha.slice(0, 10) +
      ' · 原始分析诊断 ' + result.diagnostics + ' 条'));
    cards.append(card);
  }
  const cycle = element('select');
  cycle.setAttribute('aria-label', '选择证明环');
  const proof = element('div', null, 'proof-detail');
  const controls = element('div', null, 'selectors');
  controls.append(project, cycle);
  const download = element('a', '下载排序报告与完整依赖表');
  download.href = '/api/integration-benchmarks.html';
  download.download = 'integration-order.html';
  metrics.replaceChildren(element('h3', '类集成顺序与成本下界'), download,
    element('p', '依赖方先于被依赖方集成时，成本加一。各项目以自身字典序成本为满格，数值越低越好。'),
    cards, element('h3', '逐环核对下界'),
    element('p', '每个有向环至少产生一次成本。下列证明环可以共用类，但没有共用有向边，因此成本下界可以相加。'),
    controls, proof, element('p', '已从保存的图重新计算各阶段成本。最优性仅适用于当前提取的单位成本依赖图，无法据此推断实际测试耗时。', 'mismatch'));
  function draw() {
    const result = results[project.selectedIndex];
    const nodes = result.cycles[Number(cycle.value)];
    const list = element('ol');
    for (const [i, node] of nodes.entries()) {
      const next = nodes[(i + 1) % nodes.length];
      const pending = node.rank < next.rank;
      const row = element('li', null, pending ? 'pending-edge' : '');
      row.append(element('b', pending ? '待处理 · 成本 +1' : '已集成 · 成本 0'),
        element('p', '#' + node.rank + ' ' + node.type + ' → #' + next.rank + ' ' + next.type));
      list.append(row);
    }
    proof.replaceChildren(element('strong', result.cycles.length + ' 个互不共边的证明环 · 编号为集成顺序'), list);
  }
  function choose() {
    const result = results[project.selectedIndex];
    const choices = result.cycles.map((nodes, i) => ({ i, size: nodes.length })).sort((a, b) => b.size - a.size);
    cycle.replaceChildren(...choices.map(({ i, size }) => new Option('环 ' + (i + 1) + ' · ' + size + ' 条边', i)));
    draw();
  }
  project.onchange = choose;
  cycle.onchange = draw;
  choose();
}
