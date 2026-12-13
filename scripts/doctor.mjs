import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { analyze, java, javac, root } from './runtime.mjs';

const { values } = parseArgs({ options: { json: { type: 'boolean' }, offline: { type: 'boolean' } } });
const checks = [];
async function probe(id, label, hint, action) {
  try {
    const detail = await action();
    checks.push({ id, label, ok: true, detail });
  } catch (error) {
    const message = String(error.message).split(/\r?\n/).find(Boolean) ?? '检查失败';
    checks.push({ id, label, ok: false, detail: message.slice(0, 220), hint });
  }
}
function version(cmd, args) {
  const result = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  if (result.error) throw result.error;
  const output = [result.stdout, result.stderr].join('\n').trim();
  if (result.status !== 0) throw Error(output || '无法获取版本');
  return output;
}

await probe('node', 'Node.js', '安装 Node.js 20 或更高版本', () => {
  assert.ok(Number(process.versions.node.split('.')[0]) >= 20, process.version);
  return process.version;
});
await probe('reports', '离线实验报告', '执行 npm ci 并检查 fixtures 中的实验记录', async () => {
  const { renderIntegrationReport, renderReplayReport } = await import('./report.mjs');
  const reports = [renderIntegrationReport(), renderReplayReport()];
  for (const html of reports) {
    assert.ok(html.includes('</html>') && !/<script\b/i.test(html), '报告内容不完整');
  }
  return '已核验并渲染两份内置实验报告';
});

if (!values.offline) {
  await probe('git', 'Git', '安装 Git 并将其加入 PATH', () => version('git', ['--version']));
  await probe('jdk', 'JDK', '将 JAVA_HOME 指向同一套 JDK 21 或更高版本', () => {
    const runtime = version(java, ['-version']).match(/version "([^"]+)"/)?.[1];
    const compiler = version(javac, ['-version']).match(/javac ([\d.]+)/)?.[1];
    const major = v => Number(v?.split('.')[0]);
    const detail = 'java ' + runtime + ' / javac ' + compiler;
    assert.ok(major(runtime) >= 21 && major(runtime) === major(compiler), detail);
    return detail;
  });
  const mavenBin = join(root, '.local/tools/apache-maven-3.9.11/bin');
  const local = existsSync(join(mavenBin, 'mvn.cmd'));
  await probe('maven', 'Maven', local ? '将 ' + mavenBin + ' 临时加入 PATH' : '安装 Maven 3.9 或更高版本并加入 PATH', () => {
    const output = process.platform === 'win32' ? version('cmd.exe', ['/d', '/c', 'mvn.cmd -v']) : version('mvn', ['-v']);
    const match = output.match(/Apache Maven (\d+)\.(\d+)\.(\d+)/);
    assert.ok(match && (+match[1] > 3 || (+match[1] === 3 && +match[2] >= 9)), '需要 Maven 3.9 或更高版本');
    return match[0];
  });
  await probe('analysis', '两版代码分析', '确认 JDK 和 Git 正常，再执行 mvn -B package', async () => {
    if (!existsSync(join(root, 'target/version-regression.jar'))) throw Error('缺少分析器 JAR');
    const { createFixture } = await import('./create-fixture.mjs');
    const result = analyze(createFixture(), 'baseline', 'defect');
    assert.deepEqual(result.recommendations.map(item => item.caseId).sort(), ['TC-NORMAL', 'TC-ROUND']);
    return '已识别订单舍入变更并推荐 2 条用例';
  });
  await probe('workbench', '工作台', '执行 npm ci 并允许本地回环连接', async () => {
    const { workbench } = await import('./workbench.mjs');
    const server = workbench();
    try {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const url = 'http://127.0.0.1:' + server.address().port;
      const response = await fetch(url + '/api/replay/lang-1852', { signal: AbortSignal.timeout(10000) });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).methods.length, 45);
      return '临时端口及实验接口可用';
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });
  await probe('browser', 'Playwright', '执行 npx playwright install chromium，或设置 PLAYWRIGHT_CHANNEL=msedge', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined, timeout: 20000 });
    try {
      const page = await browser.newPage({ offline: true });
      page.setDefaultTimeout(5000);
      const { renderReplayReport } = await import('./report.mjs');
      await page.setContent(renderReplayReport());
      assert.equal(await page.locator('.methods tbody tr').count(), 45);
      return (process.env.PLAYWRIGHT_CHANNEL || 'chromium') + ' ' + browser.version() + ' · 离线读取 45 个方法';
    } finally {
      await browser.close();
    }
  });
}
const ok = checks.every(row => row.ok);
if (values.json) console.log(JSON.stringify({ profile: values.offline ? 'offline' : 'full', ok, checks }));
else {
  for (const row of checks) {
    console.log((row.ok ? '通过' : '失败') + '　' + row.label + '　' + row.detail);
    if (row.hint) console.log('      建议 · ' + row.hint);
  }
  console.log('通过 ' + checks.filter(c => c.ok).length + ' / ' + checks.length + ' 项');
}
if (!ok) process.exitCode = 1;
