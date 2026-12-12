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

function header(title) {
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
</style></head><body><h1>${escape(title)}</h1>`;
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
    const compare = args[0] === '--compare';
    const file = args.at(-1);
    if (!file || !/\.html$/i.test(file) || args.length !== (compare ? 4 : 2)) throw Error('请提供运行编号和新的 .html 文件路径');
    const html = compare ? renderComparison(comparisonEvidence({ baseRun: args[1], targetRun: args[2] }))
      : renderReport(explainRun({ runId: args[0] }));
    writeFileSync(file, html, { flag: 'wx' });
    console.log(file);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
