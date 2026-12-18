import { checkTrace } from './plan-trace.mjs';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { visitPage, discoverForms, requirePagePair } from './page-profile.mjs';
import { validatePlan } from './contract-planner.mjs';
import { fingerprint } from './plan-format.mjs';

export function pageManifest(snapshot, profile) {
  requirePagePair(profile.versions);
  if (snapshot.version !== 1 || profile.source !== 'PAGE' || !isDeepStrictEqual(snapshot.profile, profile))
    throw Error('页面提交、控件或规则已变化，请重新审核');
  const plan = validatePlan(profile, snapshot.plan);
  return plan.cases.map(item => {
    const { form, rule } = profile.operations[item.operation];
    const expected = form.query.reduce((total, field) =>
      total + item.input[field.name] * rule.coefficients[field.name], rule.constant);
    return { ...item, requirement: rule.id, form: form.form, preconditions: ['仅加载指定提交的独立 HTML', '结果区域初始为空'],
      steps: [...form.query.map(({ name }) => ({ action: 'fill', name, value: String(item.input[name]) })),
        { action: 'click', id: form.submit }],
      oracle: { output: rule.output, expected: String(expected), comparison: 'EXACT_TEXT' },
      cleanup: 'CLOSE_ISOLATED_CONTEXT' };
  });
}

async function attempt(browser, revision, item, definition, directory) {
  const start = Date.now();
  const record = { attemptId: randomUUID(), sha: revision.sha, startedAt: new Date(start).toISOString(),
    cleanup: 'NOT_CREATED' };
  try {
    const observation = await visitPage(browser, revision, async page => {
      const observed = await discoverForms(page);
      if (!observed.candidates.some(form => isDeepStrictEqual(form, definition))) throw Error('控件不一致');
      const form = page.locator('#' + item.form);
      const output = form.locator('output#' + item.oracle.output);
      if ((await output.textContent()).trim()) throw Error('结果区域已有内容');
      for (const step of item.steps) {
        if (step.action === 'fill') {
          const input = form.locator('input[name="' + step.name + '"]');
          await input.fill(step.value);
          if (await input.inputValue() !== step.value) throw Error('输入未生效');
        } else {
          await form.locator('button#' + step.id).click();
        }
      }
      await output.waitFor({ state: 'visible' });
      await page.waitForFunction(id => document.getElementById(id)?.innerText.trim(), item.oracle.output);
      const actual = (await output.innerText()).trim();
      if (actual.length > 200) throw Error('输出长度超出范围');
      const image = await page.screenshot({ timeout: 4000 });
      const evidence = fingerprint(image) + '.png';
      writeFileSync(join(directory, evidence), image);
      return { status: actual === item.oracle.expected ? 'PASS' : 'FAIL', actual, evidence };
    }, record);
    Object.assign(record, observation);
  } catch (error) {
    record.status = 'ERROR';
    record.reason = error.name === 'TimeoutError' ? '定位或等待结果超时' : error.message.split('\n')[0].slice(0, 140);
  }
  return { ...record, durationMs: Date.now() - start };
}

export function pageChange({ base, baseRepeat, target, repeat }, previous) {
  if ([base, baseRepeat, target, repeat].some(s => s?.status === 'ERROR')) return 'INCONCLUSIVE';
  if (previous && previous.actual !== base.actual) return 'BASE_DRIFT';
  if ((baseRepeat && base.actual !== baseRepeat.actual) || (repeat && target.actual !== repeat.actual)) return 'UNSTABLE';
  return base.status === 'PASS' ? target.status === 'PASS' ? 'STILL_PASSING' : 'NEW_FAILURE'
    : target.status === 'PASS' ? 'FIXED' : 'STILL_FAILING';
}

export async function runPagePair(browser, versions, profile, snapshot, directory, { frozenStudy = false } = {}) {
  checkTrace(snapshot);
  const manifest = pageManifest(snapshot, profile);
  if (!isDeepStrictEqual(manifest, snapshot.manifest)) throw Error('执行清单与已审核计划不一致');
  const identities = versions.map(({ sha, file, html }) => ({ sha, file, hash: fingerprint(html) }));
  if (!isDeepStrictEqual(identities, profile.versions)) throw Error('浏览器加载内容与提交快照不符');
  mkdirSync(directory, { recursive: true });
  const results = [];
  for (const [index, item] of manifest.entries()) {
    const previous = snapshot.reuse?.previous[index];
    if (snapshot.reuse && previous?.id !== item.id) throw Error('来源用例编号不匹配');
    const definition = profile.operations[item.operation].form;
    const run = revision => attempt(browser, revision, item, definition, directory);
    const base = await run(versions[0]);
    const baseRepeat = frozenStudy ? null : await run(versions[0]);
    const target = await run(versions[1]);
    const repeat = !frozenStudy || target.status === 'FAIL' ? await run(versions[1]) : null;
    const samples = { base, ...(baseRepeat && { baseRepeat }), target, repeat };
    results.push({ id: item.id, requirement: item.requirement, expected: item.oracle.expected,
      ...samples, change: pageChange(samples, previous), ...(previous && { previousActual: previous.actual }) });
  }
  return { browser: browser.version(), versions: identities, results, ...(!frozenStudy && { protocol: 'PAGE_PAIR_V2' }) };
}
