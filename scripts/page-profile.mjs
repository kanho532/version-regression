import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { git } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';

const key = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/).refine(k => !Object.hasOwn(Object.prototype, k));
const bounded = z.number().int().min(-1000000).max(1000000);
const requirements = z.object({
  rules: z.array(z.object({
    id: z.string().trim().min(1).max(120), form: key, output: key,
    constant: bounded, coefficients: z.record(key, bounded)
  }).strict()).min(1).max(24)
}).strict();

export function pageRevision(repo, revision, file) {
  if (!/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.html$/i.test(file)) throw Error('需要仓库内的 HTML 文件');
  const cmd = (...args) => git(repo, '--no-replace-objects', ...args);
  const sha = cmd('rev-parse', '--verify', '--end-of-options', revision + '^{commit}').trim();
  const html = cmd('cat-file', 'blob', sha + ':' + file);
  return { sha, file, hash: fingerprint(html), html };
}

// Render only the selected committed HTML. No working tree, external scripts or backend.
export async function visitPage(browser, revision, action, attempt) {
  const entry = 'http://127.0.0.1/index.html';
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block', acceptDownloads: false });
  if (attempt) attempt.cleanup = 'UNCONFIRMED';
  try {
    let served = false;
    await context.route('**/*', async route => {
      if (served || route.request().url() !== entry || !route.request().isNavigationRequest())
        return route.abort();
      served = true;
      await route.fulfill({ contentType: 'text/html; charset=utf-8', body: revision.html, headers: {
        'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
      } });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(4000);
    const issues = [];
    page.on('pageerror', () => issues.push('页面脚本异常'));
    page.on('console', msg => {
      if (msg.type() === 'error' && msg.text().includes('Content Security Policy')) issues.push('页面依赖已被阻止');
    });
    await page.goto(entry);
    const result = await action(page);
    if (issues.length || context.pages().length !== 1 || page.url() !== entry)
      throw Error(issues[0] ?? '页面离开测试范围');
    return result;
  } finally {
    await context.close();
    if (attempt) attempt.cleanup = 'CLOSED';
  }
}

export async function discoverForms(page) {
  const raw = await page.locator('form').evaluateAll(forms => forms.map(form => {
    const controls = [...form.elements];
    const fields = controls.filter(c => c.type === 'number').map(c => ({
      name: c.name, min: c.min, max: c.max, step: c.step, disabled: c.disabled || c.readOnly,
      label: c.labels?.[0]?.textContent?.trim().slice(0, 100) ?? ''
    }));
    const outputs = controls.filter(c => c.tagName === 'OUTPUT').map(c => c.id);
    const submit = controls.filter(c => c.tagName === 'BUTTON' && c.type === 'submit' && !c.disabled);
    return { form: form.id, fields, outputs, submit: submit.length === 1 ? submit[0].id : '',
      inline: !form.hasAttribute('action') && !submit[0]?.hasAttribute('formaction'),
      known: controls.length === fields.length + outputs.length + submit.length,
      unique: [form, ...submit, ...controls.filter(c => c.tagName === 'OUTPUT')].every(control =>
        control.id && document.querySelectorAll('#' + CSS.escape(control.id)).length === 1) };
  }));
  const candidates = [], skipped = [];
  for (const form of raw) {
    try {
      if (!form.unique || !form.inline || !form.known || !form.outputs.length ||
          form.fields.length < 1 || form.fields.length > 8) throw Error('需要带唯一 ID 的本地数字表单、提交按钮和输出区域');
      key.parse(form.form);
      key.parse(form.submit);
      form.outputs.forEach(id => key.parse(id));
      const names = new Set();
      const query = form.fields.map(field => {
        const name = key.parse(field.name);
        if (names.has(name) || field.disabled || (field.step && field.step !== '1') ||
            !field.min || !field.max || Number(field.min) > Number(field.max)) throw Error('输入必须具备唯一名称和明确整数范围');
        names.add(name);
        return { name, type: 'integer', required: true, minimum: bounded.parse(Number(field.min)),
          maximum: bounded.parse(Number(field.max)), label: field.label };
      });
      candidates.push({ form: form.form, submit: form.submit, outputs: form.outputs, query });
    } catch (error) {
      skipped.push({ form: form.form, reason: error instanceof z.ZodError ? '控件标识或范围不支持' : error.message });
    }
  }
  return { candidates, skipped };
}

export function requirePagePair(versions) {
  if (versions?.length !== 2 || !versions[0]?.sha || !versions[1]?.sha || versions[0].sha === versions[1].sha)
    throw Error('请选择两个不同的提交');
}

export async function pageProfile(browser, versions, rules) {
  requirePagePair(versions);
  const [base, target] = versions;
  const before = await visitPage(browser, base, discoverForms);
  const after = await visitPage(browser, target, discoverForms);
  const operations = [], skipped = [...before.skipped, ...after.skipped];
  const list = rules ? requirements.parse(rules).rules : [];
  if (new Set(list.map(r => r.form)).size !== list.length || new Set(list.map(r => r.id)).size !== list.length)
    throw Error('表单与规则编号必须唯一');
  for (const form of new Set([...before.candidates, ...after.candidates, ...list].map(f => f.form))) {
    const left = before.candidates.find(c => c.form === form);
    const right = after.candidates.find(c => c.form === form);
    const rule = list.find(r => r.form === form);
    if (!left || !right || !isDeepStrictEqual(left, right)) {
      skipped.push({ form, reason: '两端表单不一致或入口不存在' });
    } else if (!rule) {
      skipped.push({ form, reason: '缺少独立业务规则' });
    } else if (!left.outputs.includes(rule.output) ||
        !isDeepStrictEqual(Object.keys(rule.coefficients).sort(), left.query.map(q => q.name).sort())) {
      skipped.push({ form, reason: '规则引用的输入或输出与页面不符' });
    } else {
      operations.push({ path: '#' + form, query: left.query, expect: { required: [rule.output] },
        form: left, rule });
    }
  }
  return { source: 'PAGE', versions: versions.map(({ sha, file, hash }) => ({ sha, file, hash })),
    candidates: { base: before.candidates, target: after.candidates }, skipped, operations };
}
