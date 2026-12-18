import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { aiArchive } from './ai-archive.mjs';
import { matches } from './contract-profile.mjs';
import { executeStep, scalarType } from './contract-runner.mjs';
import { visitPage } from './page-profile.mjs';

// Only these fixed, self-contained functions are emitted as code. All archived
// inputs, selectors and expectations are encoded as data, never as expressions.
const literal = value => JSON.stringify(value, null, 2);

function pageTests({ versions, cases }) {
  const lines = [
    "import { before, after } from 'node:test';",
    "import { chromium } from 'playwright';",
    "import { execFileSync } from 'node:child_process';",
    "import { createHash } from 'node:crypto';",
    '',
    visitPage.toString(),
    '',
    'const versions = ' + literal(versions) + ';',
    "const side = process.env.VR_TEST_SIDE || 'target';",
    "assert.ok(['base', 'target'].includes(side), 'VR_TEST_SIDE must be base or target');",
    "const version = versions[side === 'base' ? 0 : 1];",
    "const repo = process.env.VR_TEST_REPO;",
    "assert.ok(repo, 'Set VR_TEST_REPO to the trusted local repository');",
    "const html = execFileSync('git', ['-C', repo, '--no-replace-objects', 'cat-file', 'blob',",
    "  version.sha + ':' + version.file], { encoding: 'utf8', windowsHide: true });",
    "assert.equal(createHash('sha256').update(html).digest('hex'), version.hash);",
    'let browser;',
    'before(async () => { browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined }); });',
    'after(async () => { await browser?.close(); });'
  ];
  for (const { id, form, steps, oracle } of cases) {
    lines.push('', 'test(' + literal(id) + ', async () => {',
      '  await visitPage(browser, { html }, async page => {',
      '    const form = page.locator(' + literal('#' + form) + ');',
      '    const output = form.locator(' + literal('output#' + oracle.output) + ');',
      "    assert.equal((await output.textContent()).trim(), '');");
    for (const step of steps) {
      if (step.action === 'fill') {
        const selector = literal('input[name="' + step.name + '"]');
        lines.push('    await form.locator(' + selector + ').fill(' + literal(step.value) + ');',
          '    assert.equal(await form.locator(' + selector + ').inputValue(), ' + literal(step.value) + ');');
      } else if (step.action === 'click') {
        lines.push('    await form.locator(' + literal('button#' + step.id) + ').click();');
      } else throw Error('不支持的页面操作');
    }
    lines.push("    await output.waitFor({ state: 'visible' });",
      '    await page.waitForFunction(id => document.getElementById(id)?.innerText.trim(), ' + literal(oracle.output) + ');',
      '    assert.equal((await output.innerText()).trim(), ' + literal(oracle.expected) + ');',
      '  });', '});');
  }
  return lines;
}

function httpTests({ cases }) {
  const lines = [
    '// Only for an authorized, read-only local service. Deployment SHA is not verified.',
    'const port = process.env.VR_TEST_PORT;',
    "assert.ok(/^[1-9][0-9]{0,4}$/.test(port) && Number(port) <= 65535, 'Set VR_TEST_PORT');",
    '', matches.toString(), '', scalarType.toString(), '', executeStep.toString()
  ];
  for (const { id, steps, oracle } of cases) {
    const exact = oracle.exact?.map(({ id, field, expected }) => ({ id, field, expected }));
    const item = { id, steps, oracle: { required: oracle.required, properties: oracle.properties, exact } };
    lines.push('', 'test(' + literal(id + (exact?.length ? ' + exact' : ' (contract only)')) + ', async () => {',
      '  const item = ' + literal(item).replaceAll('\n', '\n  ') + ';',
      '  const result = await executeStep(port, item);',
      "  assert.equal(result.status, 'PASS', result.reason || JSON.stringify(result.checks.filter(c => !c.pass)));",
      '});');
  }
  return lines;
}

export function testCode(input, archive = aiArchive) {
  const record = archive.detail(input);
  if (!record.run || record.run.warnings.length || !record.cases.length)
    throw Error('需要已审核执行且证据完整的运行记录');
  return [
    '// Generated from an approved run. Review before running with node --test.',
    '// Plan ' + record.planId, '// Run ' + record.run.runId,
    "import { test } from 'node:test';", "import assert from 'node:assert/strict';",
    ...(record.kind === 'page' ? pageTests(record) : httpTests(record)), ''
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const text = { type: 'string' };
    const { values: { kind, plan, run, out } } = parseArgs({ options: { kind: text, plan: text, run: text, out: text } });
    if (!out?.endsWith('.test.mjs')) throw Error('请用 --out 指定新的 .test.mjs 文件');
    writeFileSync(out, testCode({ kind, planId: plan, runId: run }), { flag: 'wx' });
    console.log(out);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
