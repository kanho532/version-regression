import { element } from './experiment-views.js';
import { traceControl, samplingInfo } from './page-flow.js';

const node = key => document.getElementById('http-' + key);
const value = key => node(key).value;
const json = data => JSON.stringify(data, null, 2);

export function connectHttp(query, submit, onResult) {
  const dialog = node('flow'), status = node('status');
  let scope, previewId, planId, busy = false;
  function resetApproval() {
    for (const id of ['approve', 'trust']) node(id).checked = false;
    node('ticket').hidden = true;
    node('ticket').textContent = '';
    node('sources').replaceChildren();
  }
  function invalidate(step) {
    resetApproval();
    if (step === 1) {
      previewId = undefined;
      node('compose').hidden = true;
      node('consent').checked = false;
    }
    planId = undefined;
    node('review').hidden = true;
    status.textContent = '';
  }
  async function perform(message, job) {
    if (busy) return;
    busy = true;
    for (const el of dialog.querySelectorAll('fieldset,#http-close')) el.disabled = true;
    status.textContent = message;
    try {
      await job();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      for (const el of dialog.querySelectorAll('fieldset,#http-close')) el.disabled = false;
    }
  }
  function selection() {
    const exactJson = value('exact').trim();
    return { ...scope, entry: value('entry'), ...(exactJson && { exactJson }) };
  }
  const revise = mode => perform('校验输入并重新计算预期…', async () => {
    resetApproval();
    render(await submit('http/revise', { planId, previewId, mode,
      ...(mode === 'edit' && { candidate: value('edit') }) }));
  });
  function render(draft) {
    resetApproval();
    node('run').disabled = node('grant').disabled = false;
    planId = draft.planId;
    previewId = draft.previewId;
    const area = node('manifest');
    const [base, target] = draft.versions;
    area.replaceChildren(element('h3', draft.objective),
      element('p', draft.projectId + '　' + base.file + '　' + base.entry),
      element('p', '基线 ' + base.sha), element('p', '目标 ' + target.sha),
      element('p', '计划 ' + planId), element('p', draft.cases.length + ' 条用例，分别在两个版本独立执行两轮'),
      element('p', draft.limitations.join('。')), samplingInfo(draft.coverage.inputSampling));
    if (draft.traceId) area.append(traceControl(query, draft.traceId));
    if (draft.reuse) area.append(element('p', '复用来源 ' + draft.reuse.planId),
      element('p', '来源运行 ' + draft.reuse.runId), element('p', '新基线与历史目标观察不符时，单独标记为基线结果变化。'));
    if (draft.parentPlanId) area.append(element('p', '来源 ' + draft.parentPlanId + '　' + draft.reason));
    for (const skip of draft.coverage.skipped)
      area.append(element('p', '未纳入 ' + skip.path + '　' + skip.reason));
    if (draft.changeGaps?.reason) area.append(element('p', draft.changeGaps.reason));
    for (const [mode, label, count] of [['changes', '个代码变更取值', draft.changeGaps?.additions.length],
      ['sample', '个参数值', draft.coverage.inputSampling.available],
      ['combine', '个参数组合', draft.combinations.additions.length]]) {
      if (!count) continue;
      const button = element('button', '补充 ' + count + ' ' + label + '并重新审核');
      button.dataset.supplement = mode;
      button.onclick = () => revise(mode);
      area.append(button);
    }
    const cases = [];
    for (const c of draft.cases) {
      const block = element('details');
      const { id, title, risk, priority, kind, operation, input } = c;
      cases.push({ id, title, risk, priority, kind, operation, input });
      const exact = c.oracle.exact?.map(e => e.field + ' = ' + e.expected).join('，');
      block.append(element('summary', id + '　' + c.steps[0].resource + '　' + (exact || '检查契约字段')),
        element('p', title + '　' + risk), element('pre', json(c)));
      area.append(block);
    }
    node('edit').value = json({ objective: draft.objective, cases });
    node('edit').closest('details').open = false;
    node('review').hidden = false;
    node('review').scrollIntoView({ block: 'start' });
    status.textContent = '已冻结清单。请审查入口及逐条预期。';
  }
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  node('close').onclick = () => dialog.close();
  node('scope').oninput = () => invalidate(1);
  node('compose').oninput = () => invalidate(2);
  node('mode').onchange = () => {
    node('consent').checked = false;
    node('remote').hidden = value('mode') !== 'deepseek';
    node('local').hidden = !node('remote').hidden;
  };
  node('preview').onclick = () => perform('读取已提交文件…', async () => {
    invalidate(1);
    const preview = await submit('http/preview', selection());
    previewId = preview.previewId;
    node('schema').textContent = JSON.stringify(preview.candidateSchema, null, 2);
    node('payload').textContent = json(preview.modelPayload);
    node('profile').textContent = json(preview.profile);
    node('compose').hidden = false;
    status.textContent = '未发起模型请求，也未启动服务。';
  });
  node('draft').onclick = () => perform('生成并校验候选…', async () => {
    invalidate(2);
    const remote = value('mode') === 'deepseek';
    if (remote && !node('consent').checked) throw Error('请先确认外发范围。');
    node('consent').checked = false;
    render(await submit('http/draft', { ...selection(), previewId,
      ...(remote ? { allowRemote: true } : { candidate: value('candidate') }) }));
  });
  node('edit').oninput = () => {
    resetApproval();
    node('run').disabled = node('grant').disabled = true;
    for (const button of node('manifest').querySelectorAll('[data-supplement]')) button.disabled = true;
    status.textContent = '输入已修改，请保存修订版。';
  };
  node('revise').onclick = () => revise('edit');
  node('read').onclick = () => perform('核对服务文件摘要…', async () => {
    const files = await submit('http/sources', { planId, previewId });
    node('sources').replaceChildren(...files.flatMap((file, i) => [
      element('p', (i ? '目标 ' : '基线 ') + file.entryHash), element('pre', file.source)
    ]));
    status.textContent = '仅在本机显示，未将源码发送给模型。';
  });
  function approve(channel) {
    return perform('检查审批范围…', async () => {
      if (!node('trust').checked || !node('approve').checked) throw Error('请先确认代码可信并批准本次计划。');
      node('trust').checked = node('approve').checked = false;
      const grant = await submit('http/authorize', { planId, approvedPlan: planId, previewId, channel, trustCode: true });
      if (channel === 'MCP') {
        node('ticket').hidden = false;
        node('ticket').textContent = json({ planId, approvalId: grant.approvalId });
        status.textContent = '将以上参数交给可信 MCP 客户端调用 run_approved_http_pair。十分钟内有效，仅限本计划一次。';
        return;
      }
      status.textContent = '正在运行独立服务并重复核对结果…';
      const result = await submit('http/execute', { planId, approvalId: grant.approvalId });
      dialog.close();
      await onResult(planId, result.runId, 'contract');
    });
  }
  node('run').onclick = () => approve('WORKBENCH');
  node('grant').onclick = () => approve('MCP');
  return {
    start(input, files) {
      invalidate(1);
      scope = input;
      node('scope').hidden = false;
      node('file').textContent = scope.projectId + '　' + scope.file + '　' + scope.base.slice(0, 10) + ' → ' + scope.target.slice(0, 10);
      node('entry').replaceChildren(...files.map(file => new Option(file, file)));
      node('exact').value = node('candidate').value = '';
      node('mode').value = 'candidate';
      node('mode').onchange();
      dialog.showModal();
    },
    review(id) {
      invalidate(1);
      node('scope').hidden = true;
      dialog.showModal();
      perform('重新核对仓库与历史清单…', async () => render(await submit('http/review', { planId: id })));
    }
  };
}
