import { browserReplay } from './browser-replay.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { integrationBenchmarks } from './integration-benchmarks.mjs';
import { readReplay } from './verified-replay.mjs';
import { renderBrowserReport, renderIntegrationReport, renderReplayReport } from './report.mjs';

function asset(name) {
  return readFileSync(new URL('../web/' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
}

// These three modules share one inline module scope in the portable file.
function inlineModule(name, dependency) {
  const source = asset(name);
  const imports = source.match(/^import .*$/gm) ?? [];
  assert.deepEqual(imports, dependency ? [dependency] : [], 'Review portable imports in ' + name);
  return dependency ? source.replace(dependency, '') : source;
}

export function portablePresentation() {
  const script = [
    inlineModule('replay-view.js'),
    inlineModule('experiment-views.js', "import { replayView } from './replay-view.js';"),
    inlineModule('present.js', "import { renderReplay, renderBenchmarks, renderBrowser } from './experiment-views.js';")
  ].join('\n');
  const css = asset('style.css');
  assert.doesNotMatch(script, /<\/script/i);
  assert.doesNotMatch(css, /<\/style/i);
  const digest = createHash('sha256').update(script).digest('base64');
  const policy = "default-src 'none'; base-uri 'none'; style-src 'unsafe-inline'; script-src 'sha256-" + digest + "'";
  const checkout = browserReplay();
  const data = JSON.stringify({
    browser: { data: checkout, report: renderBrowserReport(checkout) },
    repair: { data: readReplay(), report: renderReplayReport() },
    ordering: { data: integrationBenchmarks(), report: renderIntegrationReport() }
  }).replaceAll('<', '\\u003c');
  const html = asset('present.html')
    .replace('<link rel="stylesheet" href="/style.css">', () =>
      '<meta http-equiv="Content-Security-Policy" content="' + policy + '"><style>' + css + '</style>')
    .replace('<script type="module" src="/present.js"></script>', () => '<script type="module">' + script + '</script>')
    .replace(/<p id="portable">.*<\/p>/, () => '<script id="embedded-experiments" type="application/json">' + data + '</script>')
    .replace('<small>只读演示</small>', '<small>离线交互演示</small>');
  assert.ok(html.includes('id="embedded-experiments"') && !html.includes('src="/present.js"'));
  return html;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2] ?? 'version-regression.html';
  if (!/\.html$/i.test(file)) throw Error('请提供新的 .html 文件名');
  writeFileSync(file, portablePresentation(), { flag: 'wx' });
  console.log(file);
}
