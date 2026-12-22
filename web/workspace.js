import { element } from './experiment-views.js';

const paths = {
  activity: 'M2 12h5l3-9 4 18 3-9h5',
  spark: 'M10 3Q11 12 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 3ZM19 2v6M16 5h6',
  history: 'M3 11a9 9 0 1 1 2.4 7M3 5v6h6M12 7v5l3 2',
  cases: 'M5 3h14a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM8 9l1 1 2-3M14 9h2M8 15l1 1 2-3M14 15h2',
  chart: 'M3 3v18h18M8 16v-5M13 16V5M18 16V8',
  add: 'M12 4v16M4 12h16',
  reload: 'M21 10a9 9 0 1 0-1 7M21 4v6h-6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM15 15l6 6',
  commit: 'M1 12h6m10 0h6M7 12a5 5 0 1 1 10 0 5 5 0 1 1-10 0Z',
  branch: 'M6 3v12M6 15c1-6 12-1 12-7M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM21 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  compare: 'M3 7h17l-4-4M21 17H4l4 4',
  repeat: 'M3 11V9a3 3 0 0 1 3-3h14l-3-3m3 3-3 3M21 13v2a3 3 0 0 1-3 3H4l3 3m-3-3 3-3',
  down: 'M12 3v12m-5-5 5 5 5-5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4',
  copy: 'M9 9h12v12H9zM5 15H3V3h12v2',
  tick: 'm4 12 5 5L20 6',
  close: 'M6 6l12 12M6 18 18 6',
  time: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
  book: 'M5 3h14v18H5zM9 8h6M9 12h6M9 16h3'
};
function vector(tag, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

export function icon(name) {
  const svg = vector('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' });
  svg.append(vector('path', { d: paths[name] }));
  return svg;
}

export function decorate() {
  for (const node of document.querySelectorAll('[data-icon]')) node.prepend(icon(node.dataset.icon));
  for (const button of document.querySelectorAll('[data-trigger]')) {
    button.addEventListener('click', () => document.getElementById(button.dataset.trigger)?.click());
  }
  for (const button of document.querySelectorAll('dialog > .pair:first-child > button:last-child')) {
    button.setAttribute('aria-label', '关闭');
    button.title = '关闭';
    button.classList.add('close-dialog');
    button.append(icon('close'));
  }
}

export function timestamp(value) {
  const date = new Date(value);
  const node = element('time', date.toLocaleString('sv-SE'));
  if (Number.isFinite(+date)) node.dateTime = date.toISOString();
  return node;
}

function identifier(label, value, symbol) {
  const group = element('div', null, 'identity');
  const text = element('span', label + '　' + value);
  text.title = value;
  const copy = element('button');
  copy.title = '复制' + label;
  copy.setAttribute('aria-label', copy.title);
  copy.append(icon('copy'));
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(value);
      copy.replaceChildren(icon('tick'));
      setTimeout(() => copy.replaceChildren(icon('copy')), 1500);
    } catch {
      group.classList.add('selectable');
      window.getSelection().selectAllChildren(text);
    }
  };
  group.append(icon(symbol), text, copy);
  return group;
}

const tones = { PASS: '#16b789', FAIL: '#f45d6b', ERROR: '#eb941d', SKIPPED: '#899ab5', MISSING: '#c5ccdb' };
function statistics(counts, names) {
  const block = element('div', null, 'statistics');
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const totalLabel = element('div', null, 'donut');
  const ring = vector('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' });
  const circle = { cx: 50, cy: 50, r: 44, fill: 'none', 'stroke-width': 9, pathLength: 100 };
  ring.append(vector('circle', { ...circle, stroke: '#eff2f7' }));
  totalLabel.append(ring, element('strong', total), element('span', '入选用例'));
  block.append(totalLabel);
  const entries = Object.entries(counts);
  let offset = 0;
  for (const [key, count] of entries) {
    if (count) {
      const size = 100 * count / total;
      const arc = size === 100 ? size : size - Math.min(size / 8, 1.15);
      ring.append(vector('circle', { ...circle, stroke: tones[key], 'stroke-dasharray': arc + ' ' + (100 - arc),
        'stroke-dashoffset': -offset, transform: 'rotate(-90 50 50)' }));
      offset += size;
    }
    const cell = element('div', null, 'metric metric-' + key);
    cell.append(element('span', names[key]), element('strong', count));
    block.append(cell);
  }
  return block;
}

export function overview(report, run, names, badge) {
  const section = element('section', null, 'overview');
  const heading = element('div', null, 'overview-heading');
  const title = element('h2', names[report.role]);
  title.prepend(icon('branch'));
  const sha = element('code', report.sha.slice(0, 9));
  sha.title = report.sha;
  const download = element('a', '下载离线回归报告（HTML）', 'download');
  download.title = '下载离线回归报告（HTML）';
  download.prepend(icon('down'));
  download.href = '/api/report?' + new URLSearchParams({ runId: report.runId });
  download.download = '';
  heading.append(title, sha, badge(report.status), download);
  const metadata = element('div', null, 'metadata');
  const time = timestamp(run.recordedAt);
  time.prepend(icon('time'));
  metadata.append(time, identifier('运行编号', report.runId, 'activity'));
  const references = element('details', null, 'references');
  const summary = element('summary', '版本信息');
  references.append(summary, identifier('实际提交', report.sha, 'commit'), identifier('测试计划', report.planId, 'book'));
  metadata.append(references);
  section.append(heading, metadata, statistics(report.counts, names));
  return section;
}

export function caseToolbar(items, panels, names) {
  const bar = element('div', null, 'case-toolbar');
  const title = element('h3', '用例与证据');
  const count = element('small', items.length);
  title.append(count);
  const unselected = items.filter(item => item.status === 'NOT_SELECTED').length;
  if (unselected) title.append(element('span', '含 ' + unselected + ' 条未入选'));
  const select = element('select');
  select.setAttribute('aria-label', '筛选用例状态');
  select.add(new Option('全部用例', ''));
  for (const key of new Set(items.map(c => c.status))) select.add(new Option(names[key], key));
  select.onchange = () => {
    panels.forEach((panel, i) => { panel.hidden = !!select.value && items[i].status !== select.value; });
    count.textContent = panels.filter(p => !p.hidden).length;
    if (unselected) title.lastChild.hidden = !!select.value;
  };
  bar.append(title, select);
  return bar;
}
