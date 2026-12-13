import { browserReplay } from './browser-replay.mjs';
import { integrationBenchmarks } from './integration-benchmarks.mjs';
import { readReplay } from './verified-replay.mjs';
import { replayView } from '../web/replay-view.js';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { comparisonEvidence, explainRun } from './queries.mjs';

const escape = value => String(value ?? '—').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const line = (label, value) => '<p><b>' + escape(label) + '</b>　' + escape(value) + '</p>';
function table(columns, rows) {
  if (!rows.length) return '';
  const cells = (tag, values) => '<tr>' + values.map(v => '<' + tag + '>' + escape(v) + '</' + tag + '>').join('') + '</tr>';
  return '<table><thead>' + cells('th', columns) + '</thead><tbody>' +
    rows.map(row => cells('td', row)).join('') + '</tbody></table>';
}

function coverage(data, scope) {
  if (!data) return '';
  const ratio = data.total ? data.hit + '/' + data.total + ' 行，部分覆盖 ' + data.partial + ' 行计入命中' : '没有可计算的指令行';
  return line(scope + '变更行覆盖', ratio) +
    (data.changes ?? []).filter(file => !file.reported).map(file => line('报告缺失，未计入', file.path)).join('');
}

function caseBlock(item) {
  const parts = ['<section><h3>' + escape(item.caseId + ' · v' + item.revision + '　' + item.title) + '</h3>',
    line('结果', item.status), line('决策', (item.recommended ? '系统推荐' : '系统未推荐') +
      (item.selected ? ' · 已入选' : ' · 未入选'))];
  if (item.adjustmentReason) parts.push(line('人工调整', item.adjustmentReason));
  if (item.test || item.junit) parts.push(line('测试方法', item.test ?? item.junit));
  if (item.testImpact) parts.push(line('测试源码', [item.testImpact.kind, ...(item.testImpact.changedDependencies ?? [])].join(' · ')));
  for (const reason of item.reasons) {
    parts.push(line('静态依赖 ' + reason.side, [...reason.path.map(e => e.from), reason.seed].join(' → ')));
    if (reason.path.length) parts.push(line('引用位置', reason.path.map(e => e.path + ':' + e.line).join(' · ')));
  }
  if (item.baselineComparison) parts.push(line('基线对比', item.baselineComparison.outcome +
    (item.baselineComparison.reason ? ' · ' + item.baselineComparison.reason : '')));
  if (item.error || item.reason) parts.push(line('异常或缺失原因', item.error || item.reason));
  for (const d of item.diagnostics) parts.push(line(d.kind, d.message));
  parts.push(table(['检查项', '预期', '实测'], item.assertions.map(a => [a.field, a.expected, a.actual])),
    coverage(item.coverage, '单用例'));
  if (item.evidence.length) parts.push(line('本地证据索引', item.evidence.map(e => e.kind + (e.available ? '（可用）' : '（不可用）')).join('、')));
  return parts.join('') + '</section>';
}

function header(title, extraStyle = '') {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)}</title><style>
body{max-width:960px;margin:auto;padding:4%;font:15px/1.6 system-ui,sans-serif;color:#19304a;overflow-wrap:anywhere}
h1,h2{border-bottom:2px solid #127466;padding-bottom:.35em} h3{color:#075e54}
p{margin:.4em 0;white-space:pre-wrap}section{border-left:3px solid #a9c8cf;padding-left:1em;margin:1.4em 0}
table{width:100%;border-collapse:collapse;margin:1em 0;table-layout:fixed}td,th{padding:.45em;border:1px solid #adc1ce;text-align:left}
th{background:#eef5f7}tr,h2,h3{break-inside:avoid}h2,h3{break-after:avoid}
@media print{body{font-size:10pt;padding:0}section{break-inside:avoid}}@page{margin:16mm}
${extraStyle}</style></head><body><h1>${escape(title)}</h1>`;
}

export function renderBrowserReport(snapshot) {
  const { browser, runs } = browserReplay(snapshot);
  const html = [header('订单折扣回归实验 · Playwright'),
    line('样例范围', '人为注入的舍入缺陷，以下为真实浏览器执行记录。'),
    line('浏览器版本', browser),
    line('规则 R-07', '两件商品合计后打九折，再舍入到分。0.05 元 × 2 × 90% = 0.09 元。逐件舍入则多收 1 分。'),
    line('对照组', '普通订单单价 1.00 元，两件折后应付 1.80 元。')];
  const titles = ['基线', '缺陷首测', '缺陷复测', '修复后'];
  runs.forEach(({ label, cases, path }, index) => {
    html.push('<section><h2>' + escape(titles[index] + ' · ' + label) + '</h2>',
      table(['用例', '断言', '预期', '实测', '判定'], cases.flatMap(item =>
        item.assertions.map(({ field, expected, actual }) => [
          item.caseId, field === 'uiTotal' ? '页面（元）' : '接口（分）', expected, actual,
          expected === actual ? 'PASS' : 'FAIL'
        ]))),
      line('TC-ROUND 实测调用链', path.join(' → ')), '</section>');
  });
  return html.join('\n') + '</body></html>';
}

export function renderIntegrationReport() {
  const results = integrationBenchmarks({ includeGraph: true });
  const names = { 'commons-lang': 'Commons Lang', gson: 'Gson 核心模块' };
  const html = [header('类集成测试排序实验', [
    'a{color:#075e54}nav{display:flex;flex-wrap:wrap;gap:1em}',
    '.pending{font-weight:bold;color:#923900;background:#fff1dc}',
    'tr:target{outline:2px solid #127466;outline-offset:-2px}',
    '.graph th:first-child,.rings th:first-child{width:12%}',
    '.graph th:nth-child(2){width:50%}.graph td{font:13px/1.55 monospace}',
    '@media print{nav{display:none}.appendix{break-before:page}.graph td{font-size:8pt}}',
    '@media(max-width:540px){td,th{font-size:12px;padding:3px}.graph td{font-size:11px}}'
  ].join('')), '<nav id="top"><a href="#commons-lang">Commons Lang 证明环</a><a href="#gson">Gson 证明环</a></nav>',
  '<h2>实验范围</h2>', table(['项目', '类型', '有向依赖', '循环组', '分析诊断'],
    results.map(r => [names[r.project], r.classes, r.dependencies, r.cyclicGroups, r.diagnostics])),
  '<h2>各阶段成本</h2>', table(['阶段', ...results.map(r => names[r.project])],
    [['字典序', 'lexicalCost'], ['初始排序', 'previousCost'], ['插入优化', 'insertionCost'],
      ['最终排序', 'cost'], ['独立下界', 'lowerBound']].map(([label, key]) => [label, ...results.map(r => r[key])])
      .concat([['相对字典序降幅', ...results.map(r => (100 * (1 - r.cost / r.lexicalCost)).toFixed(2) + '%')]])),
  '<section><h3>如何核对最优性</h3><p>按最终集成顺序从 1 编号。若第 i 个类型依赖第 j 个类型且 i 小于 j，则该边计入一次成本。附录按行列出所有依赖，带 + 的橙色编号表示待处理边的目标。</p>',
  '<p>沿有向环无法始终走向更小的编号，因此每个环至少贡献一次成本。证书中的环互不共用有向边，环数即为一个下界。两张图的最终成本均等于该下界。</p>',
  '<p>结果仅适用于保存的单位成本依赖图。原始分析诊断提示可能存在遗漏，成本降幅不能直接换算为测试耗时降幅。</p></section>'];
  for (const r of results) {
    const key = r.project;
    const link = (rank, pending) => '<a href="#' + key + '-' + rank + '"' +
      (pending ? ' class="pending">+' : '>') + rank + '</a>';
    html.push('<h2 class="appendix" id="' + key + '">' + names[key] + ' · 证明环</h2>',
      line('提交', r.sha), line('复核命令', 'npm run integration:proof -- fixtures/' + key + '/integration-proof.json'),
      '<nav><a href="#top">返回汇总</a><a href="#' + key + '-graph">查看完整依赖表</a></nav>',
      '<p>每条路径最后回到起点。点击编号可定位到对应类型。环编号与工作台一致。</p>',
      '<table class="rings"><thead><tr><th>环号</th><th>集成编号路径</th></tr></thead><tbody>');
    r.cycles.forEach((nodes, i) => {
      const path = [link(nodes[0].rank, false)];
      nodes.forEach((node, j) => {
        const next = nodes[(j + 1) % nodes.length];
        path.push(link(next.rank, next.rank > node.rank));
      });
      html.push('<tr><td>' + (i + 1) + '</td><td>' + path.join(' → ') + '</td></tr>');
    });
    html.push('</tbody></table><h2 class="appendix" id="' + key + '-graph">' + names[key] + ' · 完整依赖表</h2>',
      '<nav><a href="#top">返回汇总</a><a href="#' + key + '">返回证明环</a></nav>',
      '<table class="graph"><thead><tr><th>编号</th><th>类型</th><th>被依赖类型的编号</th></tr></thead><tbody>');
    r.graph.forEach(({ type, targets }, i) => {
      html.push('<tr id="' + key + '-' + (i + 1) + '"><td>' + (i + 1) + '</td><td>' + escape(type) +
        '</td><td>' + (targets.map(n => link(n, n > i + 1)).join(' · ') || '—') + '</td></tr>');
    });
    html.push('</tbody></table>');
  }
  return html.join('\n') + '</body></html>';
}

export function renderReplayReport() {
  const { issue, suite, matrix, methods } = readReplay();
  const names = { full: '全量', file: '文件映射', dual3: '双版本三层' };
  const cohorts = { all: '全部', old: '基线已有', added: '修复时新增' };
  const percent = n => n === null ? '—' : Number((100 * n).toFixed(1)) + '%';
  const scores = Object.entries(cohorts).flatMap(([cohort, label]) => {
    const { total, metrics } = replayView(methods, { cohort });
    return metrics.map(m => [label, names[m.strategy], m.selected + ' / ' + total, m.hits,
      percent(m.recall), percent(m.precision), percent(m.reduction)]);
  });
  const html = [header(issue + ' · 空字段名校验回归实验', [
    'table{font-size:14px}td,th{text-align:center;padding:6px 3px}',
    'tbody tr:nth-child(even){background:#f4f8fa}',
    '.methods th:first-child{width:51%}.methods td:first-child{text-align:left;font-family:monospace}',
    '.methods tbody tr:nth-child(-n+6){background:#fff0db;color:#753707}',
    '@media print{table{font-size:9pt}.methods{break-before:page}}',
    '@media(max-width:520px){table{font-size:12px}td,th{padding:4px 1px}.methods th:first-child{width:40%}}'
  ].join('')),
  line('Apache Commons Lang', suite),
  '<section><h2>主要结果</h2><p>基线版测试未暴露空字段名问题。修复时新增的 6 个方法在旧代码上全部失败，在修复后全部通过。</p>',
  '<p>文件映射和双版本策略都选中 18 个方法，覆盖全部 6 个失败。相对全量减少 60% 的方法，未测量耗时收益。</p></section>',
  '<h2>两套测试交叉执行</h2><p>单元格给出失败数 / 执行数。每套测试分别编译一次，再运行于两版生产代码。</p>',
  table(['测试源码', '修复前代码', '修复后代码'], matrix.map((pair, i) => [
    i ? '修复版' : '基线版', ...pair.runs.map(r => r.failed + ' / ' + r.started)
  ])),
  '<h2>按测试来源比较策略</h2>',
  table(['来源', '策略', '入选 / 总数', '命中', '召回率', '精确率', '数量减少'], scores),
  '<p>策略使用修复版测试。基线已有指基线存在同名方法。命中指选中了失败转通过的方法。该组没有失败时，召回率记为横线。</p>',
  '<div class="methods"><h2>逐方法结果</h2><p>两种筛选策略选中的集合相同。修复后全部通过。</p>',
  table(['测试方法', '来源', '入选', '修复前'], [...methods].sort((a, b) => Number(b.failed) - Number(a.failed))
    .map(m => [m.method, m.added ? '新增' : '已有', m.selected ? '是' : '否', m.failed ? '失败' : '通过'])),
  '</div><h2>复核依据</h2>'];
  for (const [i, pair] of matrix.entries()) {
    html.push('<section><h3>' + (i ? '修复版' : '基线版') + '</h3>', line('Git 提交', pair.testSha),
      line('测试类源码 SHA-256', pair.sourceHash), line('JUnit 标识集合 SHA-256', pair.runs[0].testSetHash), '</section>');
  }
  html.push('<p>本报告读取仓库内保存的实验记录。运行 npm run test:lang-1852 核对记录，运行 npm run experiment:lang-1852 从源码重新验证。</p></body></html>');
  return html.join('\n');
}

function provenance(report) {
  return report.dataset === 'surefire'
    ? report.source?.versionSource === 'LOCAL_MAVEN' ? '本机 Maven · 已核对检出提交' : '外部 Surefire · 提交由导入者声明'
    : report.dataset;
}

export function renderReport(report) {
  const source = provenance(report);
  const parts = [header('版本回归测试报告'),
    line('运行状态', report.status), line('记录时间', report.recordedAt), line('运行编号', report.runId),
    line('计划编号', report.planId), line('结果来源', source), line('基线提交', report.baseSha),
    line('目标提交', report.targetSha), line('实际执行提交 · ' + report.role, report.sha),
    table(['通过', '失败', '错误', '跳过', '缺失'], [['PASS', 'FAIL', 'ERROR', 'SKIPPED', 'MISSING'].map(k => report.counts[k])]),
    line('未匹配结果数', report.unmatched.length), coverage(report.coverage, '构建整体')];
  if (report.error) parts.push(line('运行异常', report.error));
  if (report.schedule) parts.push(line('基线排序策略', report.schedule.strategy),
    table(['顺序', '用例', '命中行数', '新增行数'], report.schedule.steps.map((s, i) => [i + 1, s.caseId, s.hit, s.added])));
  const loc = pos => pos && pos.path + ':' + pos.startLine + '–' + pos.endLine;
  const changes = report.methodChanges.flatMap(c => c.methods.map(m =>
    [m.kind, c.type + '.' + m.signature, loc(m.before), loc(m.after)]));
  if (changes.length) parts.push('<h2>关联类的方法变更</h2>',
    table(['变更', '签名', '基线位置', '目标位置'], changes));
  parts.push('<h2>用例决策与执行结果</h2><p>静态依赖仅说明推荐依据。未入选的用例不计入结果统计。截图和追踪文件不随报告导出，可按运行编号在原工作台核对可用性。</p>',
    ...report.cases.map(caseBlock), '</body></html>');
  return parts.join('\n');
}

export function renderComparison({ base, target, comparison }) {
  const labels = { NEW_FAILURE: '新增失败', PERSISTENT_FAILURE: '持续失败', FIXED: '已修复',
    STABLE_PASS: '持续通过', UNCOMPARABLE: '不可比较' };
  const exclusions = { CATALOG_CHANGED: '目录增删', REVISION_CHANGED: '用例修订变化',
    NO_VERDICT: '缺少可比结论', CONTRACT_CHANGED: '用例定义或判定规则变化',
    TEST_CONTEXT_CHANGED: '测试共享上下文已变化', TEST_METHOD_CHANGED: '测试方法已变化',
    TEST_SOURCE_UNKNOWN: '测试源码缺失或方法不唯一', TEST_DEPENDENCY_CHANGED: '跨文件测试依赖已变化' };
  const index = report => new Map(report.cases.map(c => [c.caseId, c]));
  const left = index(base);
  const right = index(target);
  const runs = [base, target];
  const keys = Object.keys(labels);
  const parts = [header('版本回归对比报告'), line('归档范围', comparison.scope),
    table(['证据', '基线运行', '目标运行'], [
      ['运行编号', base.runId, target.runId], ['记录时间', base.recordedAt, target.recordedAt],
      ['实际提交', base.sha, target.sha], ['计划编号', base.planId, target.planId],
      ['来源', ...runs.map(provenance)], ['运行状态', base.status, target.status]
    ]),
    '<h2>结果变化</h2>',
    table(Object.values(labels), [keys.map(k => comparison.counts[k])]),
    '<p>方向由所选运行决定。只有判定条件一致且两侧都有通过或失败结论的用例才参与分类。已修复表示本次转为通过，持续失败未必源自同一个缺陷。</p>'];
  if (base.sha === target.sha) parts.push(line('注意', '两次运行来自同一提交，结果变化不能归因于代码版本变化。'));
  for (const c of comparison.cases) {
    const sides = [left.get(c.caseId), right.get(c.caseId)];
    const rows = [];
    function add(label, value) {
      const values = sides.map(item => item && value(item));
      if (values.some(v => v != null && v !== '')) rows.push([label, ...values]);
    }
    add('标题', i => i.title);
    add('修订', i => i.revision);
    rows.push(['状态', c.before, c.after]);
    add('测试方法', i => i.test ?? i.junit);
    add('人工调整', i => i.adjustmentReason);
    add('异常或缺失原因', i => i.error || i.reason);
    add('诊断', i => i.diagnostics?.map(d => d.message).join(' · '));
    add('单用例变更行命中', i => i.coverage && (i.coverage.total ? i.coverage.hit + '/' + i.coverage.total : '无可计算行'));
    parts.push('<section><h3>' + escape(c.caseId + ' · ' + labels[c.outcome]) + '</h3>');
    if (c.reason) parts.push(line('排除原因', (exclusions[c.reason] ?? c.reason) + ' · ' + c.reason));
    parts.push(table(['检查项', '基线', '目标'], rows));
    const assertions = sides.flatMap((item, side) => (item?.assertions ?? []).map(a =>
      [side ? '目标' : '基线', a.field, a.expected, a.actual]));
    parts.push(table(['运行', '断言', '预期', '实测'], assertions), '</section>');
  }
  parts.push('<p>变更行命中按各自计划的代码范围计算。报告未包含本地截图和追踪文件。</p></body></html>');
  return parts.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    const replay = args[0] === '--lang-1852';
    const compare = args[0] === '--compare';
    const file = args.at(-1);
    if (!file || !/\.html$/i.test(file) || args.length !== (compare ? 4 : 2)) throw Error('请提供运行编号和新的 .html 文件路径');
    const html = args[0] === '--integration' ? renderIntegrationReport() : replay ? renderReplayReport() : compare ? renderComparison(comparisonEvidence({ baseRun: args[1], targetRun: args[2] }))
      : renderReport(explainRun({ runId: args[0] }));
    writeFileSync(file, html, { flag: 'wx' });
    console.log(file);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
