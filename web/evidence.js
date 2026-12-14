import { element } from './experiment-views.js';

const node = name => document.getElementById('inspect-' + name);
const changes = { ADDED: '新增', DELETED: '删除', MODIFIED: '修改', UNCHANGED: '无变化' };
const kinds = { page: '页面', contract: '契约', module: '模块文件' };

function details(title, data) {
  const block = element('details');
  block.append(element('summary', title), element('pre', JSON.stringify(data, null, 2)));
  return block;
}

export function connectEvidence(query, submit, openPage, openHttp) {
  const dialog = node('dialog'), result = node('result'), status = node('status');
  let busy = false;
  function clear() {
    result.replaceChildren();
    status.textContent = '';
  }
  async function load(job) {
    if (busy) return;
    busy = true;
    clear();
    status.textContent = '正在读取本机提交…';
    node('scope').disabled = node('close').disabled = true;
    try {
      await job();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      node('scope').disabled = node('close').disabled = false;
    }
  }

  async function revisions() {
    const projectId = node('project').value;
    node('base').replaceChildren();
    node('target').replaceChildren();
    if (!projectId) throw Error('请先用 npm run project:add 登记本机仓库。');
    const rows = await query('/api/revisions?' + new URLSearchParams({ projectId }));
    for (const key of ['base', 'target']) {
      for (const r of rows) node(key).add(new Option(r.sha.slice(0, 10) + '　' + (r.refs || r.subject), r.sha));
    }
    if (rows.length < 2) throw Error('登记项目需要至少两个可读提交。');
    node('base').selectedIndex = 1;
    status.textContent = '请核对两个版本的顺序。';
  }

  function render(data) {
    const { projectId, base, target, catalog, entries, java, modules, warnings } = data;
    const contract = entries.filter(e => e.kind === 'contract');
    const pages = entries.filter(e => e.action === 'PREVIEW_FORMS');
    status.textContent = '目录用例 ' + catalog.count + ' 条　契约文件 ' + contract.length +
      ' 份　可检查页面 ' + pages.length + ' 个　Java 模块 ' + modules.length + ' 个';
    result.append(details('核对版本与目录', { projectId, base, target, catalog }));
    for (const reason of warnings) result.append(element('p', reason, 'gap'));
    for (const entry of [...contract, ...entries.filter(e => e.kind !== 'contract')]) {
      const box = element('section');
      box.append(element('h3', kinds[entry.kind] + ' · ' + entry.file + '　' + changes[entry.status]));
      if (entry.reason) box.append(element('p', entry.reason, 'gap'));
      if (entry.action === 'PREVIEW_FORMS') {
        const button = element('button', '带入页面回归');
        button.onclick = () => {
          dialog.close();
          openPage({ projectId, base, target, file: entry.file });
        };
        box.append(button);
      }
      if (entry.action === 'REVIEW_CONTRACT') {
        const files = entries.filter(e => e.kind === 'module' && e.candidate).map(e => e.file);
        box.append(element('p', '两端契约一致。需核对只读前提、独立预期和服务入口。'));
        if (files.length) {
          const button = element('button', '带入接口回归');
          button.onclick = () => {
            dialog.close();
            openHttp({ projectId, base, target, file: entry.file }, files);
          };
          box.append(button);
        } else box.append(element('p', '没有可供独立启动的 .mjs 文件，仍可使用 contract 命令测试已部署服务。', 'gap'));
      }
      for (const op of entry.routes ?? []) box.append(element('p', 'GET ' + op.path + '　' + changes[op.status]));
      for (const [key, label] of [['base', '基线'], ['target', '目标']]) {
        for (const skip of entry[key]?.skipped ?? [])
          box.append(element('p', [label, skip.method?.toUpperCase(), skip.path, skip.reason].join(' '), 'gap'));
      }
      box.append(details('查看两端证据', entry));
      result.append(box);
    }
    if (!modules.length) return;
    result.append(element('h3', 'Java 源码与用例'));
    const picker = element('select');
    picker.setAttribute('aria-label', '检查 Java 模块');
    for (const m of modules) picker.add(new Option((m.module || '根目录') + '　' + changes[m.status], m.module));
    picker.value = java[0].module;
    picker.onchange = () => scan(picker.value);
    result.append(picker);
    for (const [key, label] of [['base', '基线'], ['target', '目标']]) {
      const side = java[0][key], box = element('section');
      box.append(element('h3', label + '　' + side.sha.slice(0, 10)));
      for (const problem of side.issues) box.append(element('p', problem, 'gap'));
      if (!side.spring && !side.junit && !side.issues.length) box.append(element('p', '此版本无该模块的标准 Java 源码。'));
      if (side.spring) {
        box.append(element('p', 'Spring 候选 ' + side.spring.candidates.length + ' 个'));
        for (const item of side.spring.skipped)
          box.append(element('p', [item.path, item.file, item.line, item.reason].filter(Boolean).join('　'), 'gap'));
      }
      if (side.junit) box.append(element('p', '识别到 JUnit 方法 ' + side.junit.methods.length + ' 个，未执行。'));
      box.append(details('源码位置、绑定与诊断', side));
      result.append(box);
    }
  }
  function scan(module) {
    const scope = { projectId: node('project').value, base: node('base').value, target: node('target').value, module };
    return load(async () => {
      if (!scope.projectId || !scope.base || !scope.target) throw Error('请选择项目和两个提交。');
      render(await submit('evidence', scope));
    });
  }
  node('open').onclick = () => {
    dialog.showModal();
    load(async () => {
      const ids = await query('/api/projects');
      node('project').replaceChildren(...ids.map(id => new Option(id, id)));
      await revisions();
    });
  };
  node('close').onclick = () => dialog.close();
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  node('scope').oninput = clear;
  node('project').onchange = () => load(revisions);
  node('scan').onclick = () => scan();
}
