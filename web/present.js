import { renderReplay, renderBenchmarks } from './experiment-views.js';

const metrics = document.getElementById('metrics');
let pending;
async function show() {
  pending?.abort();
  const controller = new AbortController();
  pending = controller;
  const ordering = location.hash === '#ordering';
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === (ordering ? '#ordering' : '#repair')) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  metrics.textContent = '正在核对实验记录…';
  try {
    const response = await fetch(ordering ? '/api/integration-benchmarks' : '/api/replay/lang-1852',
      { signal: controller.signal });
    if (!response.ok) throw Error('无法核验内置实验，请检查实验文件并刷新页面。');
    const data = await response.json();
    if (!controller.signal.aborted) (ordering ? renderBenchmarks : renderReplay)(metrics, data);
  } catch (error) {
    if (!controller.signal.aborted) metrics.textContent = error.message;
  }
}
window.addEventListener('hashchange', show);
show();
