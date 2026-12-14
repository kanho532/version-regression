import { renderReplay, renderBenchmarks, renderBrowser } from './experiment-views.js';

const metrics = document.getElementById('metrics');
const payload = document.getElementById('embedded-experiments');
const embedded = payload && JSON.parse(payload.textContent);
if (!embedded) {
  const study = document.createElement('a');
  study.href = '/api/business-study.html';
  study.target = '_blank';
  study.rel = 'noopener';
  study.textContent = '04　AI 测试计划';
  document.querySelector('nav').append(study);
}
const downloads = new Map();
function attachReport(key) {
  if (!downloads.has(key)) {
    const blob = new Blob([embedded[key].report], { type: 'text/html;charset=utf-8' });
    downloads.set(key, URL.createObjectURL(blob));
  }
  metrics.querySelector('a[download]').href = downloads.get(key);
}

let pending;
async function show() {
  pending?.abort();
  const controller = new AbortController();
  pending = controller;
  const key = ['#ordering', '#browser'].includes(location.hash) ? location.hash.slice(1) : 'repair';
  const render = { ordering: renderBenchmarks, browser: renderBrowser, repair: renderReplay }[key];
  const route = { ordering: '/api/integration-benchmarks', browser: '/api/replay/browser',
    repair: '/api/replay/lang-1852' }[key];
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === '#' + key) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  metrics.textContent = '正在核对实验记录…';
  try {
    if (embedded) {
      render(metrics, embedded[key].data);
      attachReport(key);
      return;
    }
    const response = await fetch(route,
      { signal: controller.signal });
    if (!response.ok) throw Error('无法核验内置实验，请检查实验文件并刷新页面。');
    const data = await response.json();
    if (!controller.signal.aborted) render(metrics, data);
  } catch (error) {
    if (!controller.signal.aborted) metrics.textContent = error.message;
  }
}
window.addEventListener('hashchange', show);
show();
