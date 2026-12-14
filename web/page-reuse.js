import { element } from './experiment-views.js';

export function reuseControls(data, query, submit, onResult) {
  const section = element('section', null, 'page-reuse');
  section.append(element('h3', '复用到下一版本'));
  if (data.run.warnings.length || data.run.rows.some(row =>
    ['UNSTABLE', 'INCONCLUSIVE', 'BASE_DRIFT'].includes(row.change))) {
    section.append(element('p', '来源证据不完整或结果不稳定。请重新核实后再复用。'));
    return section;
  }
  const start = element('button', '选择新目标');
  const panel = element('div');
  const status = element('p');
  status.setAttribute('role', 'status');
  section.append(start, panel, status);
  const base = data.versions[1].sha;
  start.onclick = async () => {
    start.disabled = true;
    try {
      const rows = await query('/api/revisions?projectId=' + encodeURIComponent(data.projectId));
      const select = element('select');
      select.setAttribute('aria-label', '复用目标提交');
      select.add(new Option('选择新的目标提交', ''));
      for (const row of rows.filter(row => row.sha !== base)) {
        select.add(new Option(row.sha.slice(0, 10) + '　' + (row.refs || row.subject), row.sha));
      }
      const confirm = element('input');
      confirm.type = 'checkbox';
      const label = element('label');
      label.append(confirm, ' 已核实原业务规则在新目标仍然适用');
      const draft = element('button', '生成复用清单');
      const area = element('div');
      panel.replaceChildren(element('p', '项目 ' + data.projectId + '，新基线 ' + base),
        element('p', '沿用已审核的输入、步骤和预期，不调用模型。规则变化时请新建计划。'),
        element('pre', JSON.stringify(data.rules, null, 2)), select, label, draft, area);
      start.hidden = true;
      const reset = () => {
        area.replaceChildren();
        status.textContent = '';
      };
      select.onchange = () => { reset(); confirm.checked = false; };
      confirm.onchange = reset;
      const lock = value => { confirm.disabled = draft.disabled = select.disabled = value; };
      draft.onclick = async () => {
        reset();
        if (!select.value || !confirm.checked) {
          status.textContent = '请选择新目标并核对业务规则。';
          return;
        }
        lock(true);
        status.textContent = '核对两个版本和来源证据…';
        try {
          const request = { planId: data.planId, runId: data.run.runId, target: select.value, confirmRules: true };
          if (data.httpReview) {
            const next = await submit('http/reuse', request);
            status.textContent = '清单已生成，执行前请核对入口并重新批准。';
            if (section.isConnected) onResult(next.planId);
            return;
          }
          const next = await submit('page/reuse', request);
          const approve = element('input');
          approve.type = 'checkbox';
          const approveLabel = element('label');
          approveLabel.append(approve, ' 确认以上新计划并在本机运行');
          const execute = element('button', '运行复用计划', 'primary');
          area.append(element('p', '目标 ' + select.value), element('p', '新计划 ' + next.planId),
            element('pre', JSON.stringify(next.manifest, null, 2)));
          if (next.skipped.length) area.append(element('pre', JSON.stringify(next.skipped, null, 2)));
          area.append(approveLabel, execute);
          status.textContent = '已保存 ' + next.manifest.length + ' 条用例，等待新审批。';
          execute.onclick = async () => {
            if (!approve.checked) {
              status.textContent = '请确认新计划后再执行。';
              return;
            }
            lock(true);
            approve.checked = false;
            approve.disabled = execute.disabled = true;
            status.textContent = '复跑历史目标并检查新版本…';
            try {
              const result = await submit('page/execute', { planId: next.planId,
                approvedPlan: next.planId, previewId: next.previewId });
              if (section.isConnected) await onResult(result.planId, result.runId);
            } catch (error) {
              status.textContent = error.message;
            } finally {
              lock(false);
              approve.disabled = execute.disabled = false;
            }
          };
        } catch (error) {
          status.textContent = error.message;
        } finally {
          lock(false);
        }
      };
    } catch (error) {
      start.disabled = false;
      status.textContent = error.message;
    }
  };
  return section;
}
