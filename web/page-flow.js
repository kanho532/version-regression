import { element } from './experiment-views.js';

const node = key => document.getElementById('page-' + key);
const value = key => node(key).value;
function field(parent, label, type) {
  const row = element('label', label);
  const input = element('input');
  input.type = type;
  row.append(input);
  parent.append(row);
  return input;
}

function collectForms({ candidates, skipped }) {
  const area = node('fields');
  area.replaceChildren();
  const readers = [];
  for (const form of candidates.base) {
    if (!candidates.target.some(other => JSON.stringify(other) === JSON.stringify(form))) continue;
    const box = element('section');
    const enabled = field(box, '纳入表单 ' + form.form, 'checkbox');
    enabled.checked = true;
    const id = field(box, '规则编号', 'text');
    const label = element('label', '观察字段');
    const output = element('select');
    for (const key of form.outputs) output.add(new Option(key, key));
    label.append(output);
    box.append(label);
    const constant = field(box, '固定值', 'number');
    const coefficients = form.query.map(q => {
      const input = field(box, q.name + ' 的系数（输入范围 ' + q.minimum + ' 至 ' + q.maximum + '）', 'number');
      return [q.name, input];
    });
    readers.push(() => {
      if (!enabled.checked) return [];
      if (!id.value.trim() || [constant, ...coefficients.map(pair => pair[1])]
          .some(input => !Number.isSafeInteger(input.valueAsNumber) || Math.abs(input.valueAsNumber) > 1000000))
        throw Error('请填写规则编号和所有整数系数，绝对值不能超过 100 万。');
      return [{ form: form.form, id: id.value.trim(), output: output.value, constant: constant.valueAsNumber,
        coefficients: Object.fromEntries(coefficients.map(([name, input]) => [name, input.valueAsNumber])) }];
    });
    area.append(box);
  }
  for (const issue of skipped.filter(s => s.reason !== '缺少独立业务规则'))
    area.append(element('p', (issue.form || '未命名表单') + '　' + issue.reason));
  node('preview').disabled = !readers.length;
  if (!readers.length) area.append(element('p', '没有两端一致且符合要求的数字表单。请检查页面和版本。'));
  return () => readers.flatMap(read => read());
}

export function traceControl(query, traceId) {
  const box = element('section');
  const control = element('button', '查看模型原稿与校验记录');
  control.type = 'button';
  box.append(control);
  control.onclick = async () => {
    control.disabled = true;
    try {
      const trace = await query('/api/generated/trace?' + new URLSearchParams({ traceId }));
      box.replaceChildren(element('p', trace.model + '　' + trace.provider + '　' + trace.durationMs + ' 毫秒'),
        element('p', '模型记录 ' + traceId));
      for (const [i, attempt] of trace.attempts.entries()) {
        const part = element('details');
        part.append(element('summary', (i ? '修订稿' : '首稿') + (attempt.accepted ? '　校验通过' : '　未通过')),
          element('p', attempt.issues?.join(' / ') || attempt.format),
          element('pre', trace.replies[i] ?? '原文未保存'));
        box.append(part);
      }
    } catch {
      control.textContent = '模型记录无法核对，点击重试';
      control.disabled = false;
    }
  };
  return box;
}

export function samplingInfo(sampling) {
  const view = element('details');
  const { covered, total, gaps, unmeasured } = sampling;
  view.append(element('summary', total ? '计划取样 ' + covered + '/' + total + '，缺少 ' + gaps.length + ' 个点' : '无适用取样点'),
    element('p', '按单个参数检查边界、等距整数、枚举、布尔及可选参数缺省。未核实业务组合，也未统计执行结果。'));
  for (const g of gaps) view.append(element('p', '操作 ' + g.operation + '　' + g.parameter +
    '　' + g.why + (g.omit ? '' : '　' + JSON.stringify(g.value))));
  for (const g of unmeasured) view.append(element('p', '操作 ' + g.operation + '　' + g.parameter + ' 无可自动取样的值'));
  return view;
}

export function connectPageFlow(query, submit, onResult) {
  const dialog = node('flow');
  const status = node('status');
  let busy = false, readRules, previewId, planId;
  function invalidate(step) {
    if (step <= 1) node('rules').hidden = true;
    if (step <= 2) {
      node('create').hidden = true;
      previewId = undefined;
      node('authorize').checked = false;
    }
    node('review').hidden = true;
    node('approve').checked = false;
    planId = undefined;
    status.textContent = '';
  }
  async function perform(message, fn) {
    if (busy) return;
    busy = true;
    for (const el of dialog.querySelectorAll('fieldset,#page-close')) el.disabled = true;
    status.textContent = message;
    try {
      await fn();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      for (const el of dialog.querySelectorAll('fieldset,#page-close')) el.disabled = false;
    }
  }
  async function revisions() {
    node('base').replaceChildren();
    node('target').replaceChildren();
    if (!value('project')) {
      status.textContent = '尚无已登记项目，请先使用 npm run project:add 登记本地仓库。';
      return;
    }
    const rows = await query('/api/revisions?projectId=' + encodeURIComponent(value('project')));
    for (const row of rows) {
      const title = row.sha.slice(0, 10) + '　' + (row.refs || row.subject);
      for (const key of ['base', 'target']) node(key).add(new Option(title, row.sha));
    }
    if (rows.length > 1) node('base').selectedIndex = 1;
    status.textContent = rows.length > 1 ? '请核对提交顺序和页面路径。' : '需要至少两个提交。';
  }
  function scope() {
    if (!value('base') || value('base') === value('target')) throw Error('请选择两个不同的提交。');
    return { projectId: value('project'), base: value('base'), target: value('target'), file: value('file').trim() };
  }
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  node('close').onclick = () => dialog.close();
  function open(scope) {
    invalidate(1);
    node('candidate').value = '';
    dialog.showModal();
    perform('读取登记项目…', async () => {
      const ids = await query('/api/projects');
      node('project').replaceChildren(...ids.map(id => new Option(id, id)));
      if (scope) node('project').value = scope.projectId;
      await revisions();
      if (scope) {
        node('base').value = scope.base;
        node('target').value = scope.target;
        node('file').value = scope.file;
        if (!node('base').value || !node('target').value) throw Error('所选版本不在当前列表，请重新检查。');
      }
    });
  }
  node('start').onclick = () => open();
  node('project').onchange = () => perform('读取提交…', revisions);
  node('controls').oninput = () => invalidate(1);
  node('rules').oninput = () => invalidate(2);
  node('create').oninput = () => invalidate(3);
  node('mode').onchange = () => {
    node('authorize').checked = false;
    node('consent').hidden = value('mode') !== 'deepseek';
    node('editor').hidden = !node('consent').hidden;
  };
  node('discover').onclick = () => perform('正在离线加载两端页面…', async () => {
    invalidate(1);
    const { profile } = await submit('page/preview', scope());
    readRules = collectForms(profile);
    node('rules').hidden = false;
    status.textContent = '识别完成。请为需要执行的表单填写规则。';
  });
  node('preview').onclick = () => perform('核对独立规则…', async () => {
    invalidate(2);
    const rules = readRules();
    if (!rules.length) throw Error('请至少选择一个表单。');
    const preview = await submit('page/preview', { ...scope(), rules });
    if (preview.modelPayload.length !== rules.length) throw Error('表单与规则不一致，请重新识别。');
    previewId = preview.previewId;
    node('schema').textContent = JSON.stringify(preview.candidateSchema, null, 2);
    node('payload').textContent = JSON.stringify(preview.modelPayload, null, 2);
    node('create').hidden = false;
    status.textContent = '尚未调用模型，请核对字段和标签文字。';
  });
  node('draft').onclick = () => perform('正在校验计划…', async () => {
    invalidate(3);
    const mode = value('mode');
    if (mode === 'deepseek' && !node('authorize').checked) throw Error('请先核对摘要并确认外发。');
    if (mode === 'candidate' && !value('candidate').trim()) throw Error('请粘贴 JSON 候选方案。');
    const options = mode === 'deepseek' ? { allowRemote: true } : { candidate: value('candidate') };
    node('authorize').checked = false;
    status.textContent = '生成和校验中，请稍候…';
    const draft = await submit('page/draft', { ...scope(), rules: readRules(), previewId, mode, ...options });
    renderDraft(draft);
  });
  function renderDraft(draft) {
    node('approve').checked = false;
    planId = draft.planId;
    const area = node('manifest');
    area.replaceChildren(element('h3', draft.objective), element('p', '基线 ' + value('base')),
      element('p', '目标 ' + value('target')), element('p', '计划 ' + planId),
      element('p', (draft.model === 'SUPPLEMENT' ? '本地补测计划' : draft.model) +
        '　' + draft.manifest.length + ' 条用例'), samplingInfo(draft.sampling));
    if (draft.traceId) area.append(traceControl(query, draft.traceId));
    if (draft.changeGaps?.reason) area.append(element('p', draft.changeGaps.reason));
    if (draft.changeGaps?.additions.length) {
      const button = element('button', '补充 ' + draft.changeGaps.additions.length + ' 个代码变更取值并重新审核');
      button.type = 'button';
      button.onclick = () => perform('正在核对分支输入…', async () => {
        node('approve').checked = false;
        renderDraft(await submit('page/supplement', { planId, previewId, changes: true }));
      });
      area.append(button);
    }
    if (draft.sampling.available) {
      const button = element('button', '本地补充 ' + draft.sampling.available + ' 条并重新审核');
      button.type = 'button';
      button.onclick = () => perform('按参数约束补充用例…', async () => {
        node('approve').checked = false;
        renderDraft(await submit('page/supplement', { planId, previewId }));
      });
      area.append(button);
    }
    if (draft.combinations.missing) {
      const { missing, additions } = draft.combinations;
      area.append(element('p', '另有 ' + missing + ' 个双参数边界组合未取样。请先检查参数是否可以共同使用。'));
      if (additions.length) {
        const pair = element('button', '补充 ' + additions.length + ' 个参数组合并重新审核');
        pair.type = 'button';
        pair.onclick = () => perform('正在生成组合清单…', async () => {
          node('approve').checked = false;
          renderDraft(await submit('page/supplement', { planId, previewId, pair: true }));
        });
        area.append(pair);
      }
    }
    for (const item of draft.manifest) {
      const info = element('details');
      info.append(element('summary', item.id + '　' + item.title + '　预期 ' + item.oracle.expected),
        element('pre', JSON.stringify(item, null, 2)));
      area.append(info);
    }
    node('review').hidden = false;
    status.textContent = '计划已保存，尚未执行。';
  }
  node('execute').onclick = () => perform('正在执行两端计划并保存证据…', async () => {
    if (!node('approve').checked || !planId) throw Error('请核对清单并确认执行。');
    node('approve').checked = false;
    const result = await submit('page/execute', { planId, approvedPlan: planId, previewId });
    dialog.close();
    await onResult(result.planId, result.runId);
  });
  return open;
}
