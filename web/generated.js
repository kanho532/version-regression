import { connectHttp } from './http-flow.js';
import { connectEvidence } from './evidence.js';
import { reuseControls } from './page-reuse.js';
import { connectPageFlow, samplingInfo, traceControl } from './page-flow.js';
import { element } from './experiment-views.js';

const byId = key => document.getElementById('generated-' + key);
const changes = {
  BASE_DRIFT: '基线结果变化', STILL_PASSING: '持续通过', NEW_FAILURE: '新增失败', FIXED: '已修复', STILL_FAILING: '持续失败',
  UNSTABLE: '复测不一致', INCONCLUSIVE: '无法判定', PASS: '符合契约', FAIL: '违反契约',
  REVIEW: '待复核', ERROR: '执行错误'
};
function show(data, query) {
  const container = byId('result');
  const { run, bounds } = data;
  const warnings = run?.warnings ?? [];
  const meta = element('details');
  meta.append(element('summary', '版本与计划摘要'), element('p', '计划 ' + data.planId));
  if (run) meta.append(element('p', '运行 ' + run.runId));
  data.versions.forEach(({ sha, file }, i) => meta.append(element('p',
    (data.versions.length === 2 ? (i ? '目标 ' : '基线 ') : '契约 ') + sha + ' ' + (file ?? '源码规则'))));
  if (data.kind === 'contract' && data.versions.length === 2) {
    meta.append(element('pre', JSON.stringify(data.versions, null, 2)));
    if (run) meta.append(element('p', run.runtime + '　临时目录已清理'));
  }
  if (data.reuse) meta.append(element('p', '来源计划 ' + data.reuse.planId), element('p', '来源运行 ' + data.reuse.runId));
  if (data.origin) meta.append(element('p', '计划来源 ' + data.origin));
  if (run?.approval) meta.append(element('p', '执行入口 ' + run.approval.channel + '　审批记录 ' + run.approval.approvalId));
  if (data.parentPlanId) meta.append(element('p', '修订自 ' + data.parentPlanId + '，' + data.reason));
  if (data.attempts) meta.append(element('pre', JSON.stringify(data.attempts, null, 2)));
  container.replaceChildren(element('h3', data.objective), element('p', data.scope),
    element('p', (data.reuse ? '复用历史用例' : data.model === 'SUPPLEMENT' ? '本地补测计划' : data.model === 'CANDIDATE' ? '导入候选' : data.model) +
      (data.usage?.total_tokens ? '，共 ' + data.usage.total_tokens + ' tokens' : '') +
      '，数值边界覆盖 ' + (bounds.total ? bounds.covered + '/' + bounds.total : '不适用')), samplingInfo(data.sampling), meta);
  if (data.trace) container.append(traceControl(query, data.trace.traceId));
  if (run && !warnings.length) {
    const download = element('a', '下载测试代码（.test.mjs）');
    download.href = '/api/generated/test-code?' + new URLSearchParams({
      kind: data.kind, planId: data.planId, runId: run.runId
    });
    download.download = 'regression-' + data.planId.slice(0, 10) + '.test.mjs';
    container.append(download, element('p', data.kind === 'page'
      ? '需安装 Playwright 并设置 VR_TEST_REPO。默认验证目标提交，VR_TEST_SIDE=base 可验证基线。'
      : '设置 VR_TEST_PORT 指向已授权的本机只读服务。独立脚本不验证部署提交。'));
  }
  if (data.kind === 'contract' && data.cases.some(item => !item.oracle.exact?.length))
    container.append(element('p', '部分用例只检查响应契约。类型和范围通过时，业务数值仍可能有误。', 'archive-warning'));
  if (data.skipped?.length) {
    const omitted = element('details');
    omitted.append(element('summary', '未纳入的入口（' + data.skipped.length + '）'),
      element('pre', JSON.stringify(data.skipped, null, 2)));
    container.append(omitted);
  }
  for (const problem of warnings) container.append(element('p', problem.id + ' ' + problem.message, 'archive-warning'));
  const cases = data.cases.map((item, i) => ({ item, row: run?.rows[i] }));
  const important = row => row && !['PASS', 'STILL_PASSING'].includes(row.change ?? row.status);
  cases.sort((a, b) => Number(!!important(b.row)) - Number(!!important(a.row)));
  for (const { item, row } of cases) {
    const block = element('details');
    const incomplete = warnings.some(problem => problem.id === item.id);
    const contractOnly = data.kind === 'contract' && !item.oracle.exact?.length;
    const status = !row ? '未执行' : incomplete ? '证据不全' :
      contractOnly && row.change === 'STILL_PASSING' ? '仅契约通过' : changes[row.change ?? row.status];
    const heading = element('summary', null, 'case-heading');
    const state = row?.change ?? row?.status;
    const tone = !row ? '' : incomplete ? 'INCOMPLETE' : ['STILL_PASSING', 'FIXED', 'PASS'].includes(state) ? 'PASS'
      : ['NEW_FAILURE', 'STILL_FAILING', 'FAIL'].includes(state) ? 'FAIL' : 'ERROR';
    heading.append(element('code', item.id), element('span', item.title), element('span', status, 'badge ' + tone));
    block.append(heading,
      element('p', item.priority + '　' + item.risk),
      element('p', '输入 ' + JSON.stringify(item.input)));
    if (row && data.kind === 'page') {
      block.append(element('p', '依据 ' + row.requirement + '，预期 ' + row.expected));
      if (row.previousActual != null) block.append(element('p', '历史目标实测 ' + row.previousActual));
      const strip = element('div', null, 'evidence-strip');
      for (const [stage, label] of [['base', '基线'], ['baseRepeat', '基线复测'], ['target', '目标'], ['repeat', '目标复测']]) {
        const sample = row[stage];
        if (!sample) continue;
        const figure = element('figure');
        figure.append(element('figcaption', label + '　' + (sample.actual ?? sample.reason ?? '无观察')));
        if (sample.attemptId) {
          const info = element('details');
          info.append(element('summary', sample.durationMs + ' 毫秒 · ' + (sample.cleanup === 'CLOSED' ? '已清理' : '核对清理')),
            element('pre', JSON.stringify(sample, null, 2)));
          figure.append(info);
        }
        if (sample.evidence && !warnings.some(w => w.id === item.id && w.message.startsWith(stage + ' '))) {
          const link = element('a');
          link.href = '/api/generated/image?' + new URLSearchParams({ runId: run.runId, name: sample.evidence });
          link.target = '_blank';
          link.rel = 'noopener';
          const image = element('img');
          image.alt = label + '截图';
          image.loading = 'lazy';
          image.src = link.href;
          link.append(image);
          figure.append(link);
        }
        strip.append(figure);
      }
      block.append(strip);
    } else if (row && data.versions.length === 2) {
      if (data.reuse) {
        const previous = data.reuse.previous.find(p => p.id === row.id);
        const history = element('details');
        history.append(element('summary', '历史目标观察　' + changes[previous.status]),
          element('pre', JSON.stringify(previous.checks, null, 2)));
        block.append(history);
      }
      for (const [stage, label] of [['base', '基线'], ['baseRepeat', '基线复测'], ['target', '目标'], ['repeat', '目标复测']]) {
        const sample = row[stage];
        const info = element('details');
        info.append(element('summary', label + '　' + changes[sample.status] + '　' + sample.durationMs + ' 毫秒'),
          element('pre', JSON.stringify(sample, null, 2)));
        block.append(info);
      }
    } else if (row) {
      if (row.reason) block.append(element('p', row.reason));
      block.append(element('pre', JSON.stringify(row.checks, null, 2)));
    }
    const steps = element('details');
    steps.append(element('summary', '审核清单与断言依据'), element('pre', JSON.stringify(item, null, 2)));
    block.append(steps);
    container.append(block);
  }
}

export function connectArchive(query, submit) {
  const dialog = document.getElementById('generated');
  const kind = byId('kind'), plan = byId('plan'), run = byId('run'), status = byId('status');
  let offset = 0, epoch = 0, plans = [];
  const limit = 10;
  async function detail() {
    const token = ++epoch;
    byId('result').replaceChildren();
    status.textContent = '正在核对记录…';
    try {
      const args = new URLSearchParams({ kind: kind.value, planId: plan.value });
      if (run.value) args.set('runId', run.value);
      const data = await query('/api/generated/detail?' + args);
      if (token !== epoch) return;
      show(data, query);
      if (data.httpReview) {
        const button = element('button', '审核接口计划');
        button.onclick = () => http.review(data.planId);
        byId('result').prepend(button);
      }
      if ((data.kind === 'page' || data.httpReview) && data.projectId && data.run)
        byId('result').append(reuseControls(data, query, submit, data.httpReview ? http.review : openResult));
      status.textContent = !data.run ? '仅查看计划，未选择执行记录' :
        data.run.warnings.length ? '证据不完整，请查看下方提示' : '已核对归档摘要和用例关联';
    } catch {
      if (token === epoch) status.textContent = '记录无法核对，请检查本地归档。';
    }
  }
  function selectPlan() {
    const active = plans.find(item => item.planId === plan.value);
    run.replaceChildren(new Option('仅查看计划', ''));
    for (const item of active.runs) run.add(new Option(new Date(item.time).toLocaleString() + '　' + item.runId.slice(0, 10), item.runId));
    run.value = active.runs[0]?.runId ?? '';
    return detail();
  }
  async function load(start = 0) {
    const token = ++epoch;
    status.textContent = '正在读取本地计划…';
    plan.replaceChildren();
    run.replaceChildren();
    byId('result').replaceChildren();
    byId('count').textContent = '';
    byId('prev').disabled = byId('next').disabled = true;
    try {
      const data = await query('/api/generated?' + new URLSearchParams({ kind: kind.value, offset: start, limit }));
      if (token !== epoch) return;
      plans = data.plans;
      offset = start;
      byId('count').textContent = '共 ' + data.total + ' 份计划' + (data.warnings.length ? '，另有 ' + data.warnings.length + ' 项归档异常' : '');
      byId('prev').disabled = !offset;
      byId('next').disabled = offset + limit >= data.total;
      for (const item of plans) plan.add(new Option(item.objective + '　' + item.planId.slice(0, 10), item.planId));
      if (plans.length) await selectPlan();
      else status.textContent = '暂无计划，可通过命令行生成后重新打开。';
    } catch {
      if (token === epoch) status.textContent = '无法读取计划列表。';
    }
  }
  async function openResult(planId, runId, type = 'page') {
    kind.value = type;
    await load();
    if (!plans.some(item => item.planId === planId)) return;
    plan.value = planId;
    await selectPlan();
    if (run.value !== runId) {
      run.value = runId;
      await detail();
    }
  }
  const openPage = connectPageFlow(query, submit, openResult);
  const http = connectHttp(query, submit, openResult);
  connectEvidence(query, submit, openPage, http.start);
  byId('open').onclick = () => { dialog.showModal(); load(); };
  byId('close').onclick = () => dialog.close();
  byId('prev').onclick = () => load(offset - limit);
  byId('next').onclick = () => load(offset + limit);
  kind.onchange = () => load();
  plan.onchange = selectPlan;
  run.onchange = detail;
}
