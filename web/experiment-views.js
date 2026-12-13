import { replayView } from './replay-view.js';

export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = String(text);
  if (className) node.className = className;
  return node;
}

export const strategies = { full: '全量', file: '文件映射', direct: '直接类关联', target3: '目标版三层',
  dual1: '双版本一层', dual2: '双版本两层', dual3: '双版本三层' };
export const percent = value => value == null ? '—' : Number((100 * value).toFixed(1)) + '%';

export function renderReplay(metrics, { issue, runs, methods, suite, matrix }) {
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

export function renderBenchmarks(metrics, results) {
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

export function renderBrowser(metrics, { browser, runs }) {
  const labels = { baseline: '基线', 'defect-first': '缺陷首测', 'defect-repeat': '缺陷复测', fixed: '修复后' };
  const download = element('a', '下载订单回归报告');
  download.href = '/api/replay/browser.html';
  download.download = 'checkout.html';
  const grid = element('div', null, 'checkout-grid');
  metrics.replaceChildren(element('h3', '订单折扣 · 一分钱的偏差'), download,
    element('p', '人为注入的舍入错误。两件单价 0.05 元的商品打九折，合计后舍入应为 0.09 元。逐件舍入再相加会得到 0.10 元。'),
    element('p', 'Playwright 实测快照 · 浏览器版本 ' + browser), grid);
  for (const run of runs) {
    const card = element('article');
    card.append(element('h4', labels[run.label]));
    for (const item of run.cases) {
      const [ui, api] = item.assertions;
      card.append(element('strong', item.caseId + ' · ' + item.status, item.status),
        element('p', '页面 ' + ui.actual + ' 元（预期 ' + ui.expected + ' 元）'),
        element('p', '接口 ' + api.actual + ' 分（预期 ' + api.expected + ' 分）'));
    }
    const path = element('details');
    path.append(element('summary', '查看舍入用例调用链'),
      element('p', run.path.map(type => type.split('.').pop()).join(' → ')));
    card.append(path);
    grid.append(card);
  }
}
