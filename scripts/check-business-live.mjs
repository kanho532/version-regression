import './freeze-business-junit.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { git, root, writeJson } from './runtime.mjs';
import { workbench } from './workbench.mjs';

// Separate developer demonstration, excluded from every holdout denominator.
// Run in three phases to review both the outbound payload and the bound source.
const dir = join(root, '.local/business-junit-v2/live-ui');
const repo = join(dir, 'repo');
process.env.REGRESSION_PROJECTS = join(dir, 'registry.json');
process.env.VR_GENERATED_ARCHIVE = join(dir, 'archive');
const get = key => JSON.parse(readFileSync(join(dir, key + '.json')));
const save = (key, value) => writeFileSync(join(dir, key + '.json'), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const action = process.argv[2];
if (action === 'prepare') {
  mkdirSync(dir);
  const src = join(repo, 'src/main/java/repairs');
  mkdirSync(src, { recursive: true });
  git(repo, 'init', '-q');
  const source = (name, value) => writeFileSync(join(src, name + '.java'), 'package repairs;\n' + value);
  source('Details', 'public record Details(int hours, boolean urgent) {}');
  source('Ticket', 'public class Ticket { private Details job; public void setJob(Details d){job=d;} public Details getJob(){return job;} }');
  source('Invoice', 'public record Invoice(int price) {}');
  source('Labor', '@org.springframework.stereotype.Component public class Labor { public int price(int hours) { return hours * 14; } }');
  function commit(n) {
    source('Workshop', [
      '@org.springframework.stereotype.Service public class Workshop {',
      ' private final Labor labor;',
      ' public Workshop(Labor labor) { this.labor = labor; }',
      ' public Invoice invoice(Ticket ticket) {',
      '   if (ticket == null || ticket.getJob().hours() == 0) return new Invoice(0);',
      '   int amount = labor.price(ticket.getJob().hours());',
      '   if (ticket.getJob().urgent()) {',
      '     return new Invoice(amount + (ticket.getJob().hours() >= ' + n + ' ? 30 : 11));',
      '   }',
      '   return new Invoice(amount);',
      ' }',
      '}'
    ].join('\n'));
    git(repo, 'add', 'src');
    git(repo, '-c', 'user.name=local', '-c', 'user.email=developer@example.org', 'commit', '-qm', 'rule' + n);
    return git(repo, 'rev-parse', 'HEAD').trim();
  }
  const base = commit(23), target = commit(24);
  const spec = { mode: 'SPRING', type: 'repairs.Workshop', method: 'invoice', beans: ['repairs.Labor'],
    args: [{ type: 'repairs.Ticket', set: [{ property: 'job', value: { type: 'repairs.Details',
      create: ['hours','urgent'], properties: ['hours','urgent'] } }] }],
    fields: [{ name: 'hours', type: 'int', min: 0, max: 48 }, { name: 'urgent', type: 'boolean' }],
    result: { type: 'repairs.Invoice', accessor: 'price' }, returns: 'int', count: 4,
    concept: 'Workshop labour invoice with a surcharge for urgent repairs',
    requirement: '14 per hour. No fee for zero hours. Urgent fee 11 below 23 hours and 30 thereafter.',
    expected: 'hours == 0 ? 0 : hours * 14 + (urgent ? (hours < 23 ? 11 : 30) : 0)' };
  writeJson(process.env.REGRESSION_PROJECTS, [{ id: 'workshop', repo, catalog: 'fixtures/empty-catalog.json' }]);
  save('input', { projectId: 'workshop', base, target, spec });
  console.log({ concept: spec.concept, parameters: spec.fields, count: spec.count, returns: spec.returns });
} else {
  assert.ok(['draft','execute'].includes(action));
  const { base, target, spec } = get('input');
  const server = workbench().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    page.setDefaultTimeout(200000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.click('#generated-open');
    await page.click('#bj-open');
    const click = async (selector, key) => {
      const result = page.waitForResponse(r => r.url().endsWith('/api/business-junit/' + key));
      await page.click('#bj-' + selector);
      const response = await result;
      const data = await response.json();
      if (!response.ok()) throw Error(data.error);
      return data;
    };
    if (action === 'draft') {
      assert.equal(process.argv[3], '--allow-remote');
      save('request-start', { time: new Date().toISOString() });
      await page.selectOption('#bj-base', base);
      await page.selectOption('#bj-target', target);
      await page.fill('#bj-spec', JSON.stringify(spec));
      const preview = await click('preview', 'preview');
      assert.deepEqual(preview.modelPayload, { concept: spec.concept, parameters: spec.fields, count: spec.count, returns: spec.returns });
      await page.selectOption('#bj-mode', 'remote');
      assert.ok(await page.isDisabled('#bj-draft'));
      await page.check('#bj-consent');
      const draft = await click('draft', 'draft');
      save('draft', draft);
      const approved = draft.branches.additions.length ? await click('add', 'supplement') : draft;
      save('selected', approved);
      console.log(draft.usage, approved.planId, approved.code);
    } else {
      const selected = get('selected');
      assert.equal(process.argv[3], selected.planId);
      await page.selectOption('#bj-history', selected.planId + '/');
      const plan = await click('restore','review');
      assert.equal(plan.code, selected.code);
      await page.locator('#bj-source').filter({ hasText: 'context.getBean' }).waitFor();
      await page.check('#bj-approved');
      const download = page.waitForEvent('download');
      await page.click('#bj-download');
      const file = await download;
      assert.equal(readFileSync(await file.path(), 'utf8'), selected.code);
      writeFileSync(join(dir, 'GeneratedRegressionTest.java'), selected.code, { flag: 'wx' });
      await page.check('#bj-trust');
      const result = await click('execute', 'execute');
      save('run', result);
      await page.locator('#bj-results').filter({ hasText: 'JaCoCo' }).waitFor();
      await page.locator('#bj').screenshot({ path: join(dir, 'workbench.png') });
      console.log(result.outcomes, result.base.coverage, result.target.coverage);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
}
