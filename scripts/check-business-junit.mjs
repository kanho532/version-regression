import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { git, writeJson } from './runtime.mjs';
import { handleBusiness } from './business-junit-service.mjs';

const dir = mkdtempSync(join(tmpdir(), 'vr-injection-'));
process.env.VR_GENERATED_ARCHIVE = join(dir, 'archive');
process.env.REGRESSION_PROJECTS = join(dir, 'registry.json');
const file = join(dir, 'src/main/java/charging');
const spec = {
  type: 'charging.Monitor', mode: 'SPRING', method: 'evaluate', returns: 'int', count: 1,
  fields: [{ name: 'load', type: 'int', min: 0, max: 45 }, { name: 'online', type: 'boolean' }],
  args: [{ type: 'charging.Packet', set: [{ property: 'sensor', value: {
    type: 'charging.Sensor', create: ['load', 'online'], properties: ['power', 'active'] } }] }],
  beans: ['charging.Limit', 'charging.Scale'], result: { type: 'charging.Score', accessor: 'points' },
  concept: '充电站功率告警', requirement: '离线或零负载记零，在线达到 17 记 9，其他记 2',
  expected: '!online || load == 0 ? 0 : load >= 17 ? 9 : 2'
};
const candidate = JSON.stringify({ objective: '开发测试', methods: [{ risk: '无功率',
  code: '@Test void testIdle() { assertEquals(EXPECTED, Subject.call(0, false)); }' }] });
let server, browser;
try {
  git(dir, 'init', '-q');
  mkdirSync(file, { recursive: true });
  mkdirSync(join(dir, 'src/test/java'), { recursive: true });
  writeFileSync(join(dir, 'src/test/java/Broken.java'), 'invalid Java test');
  const source = (name, text) => writeFileSync(join(file, name + '.java'), 'package charging;\n' + text);
  source('Sensor', 'public record Sensor(int power, boolean active) {}');
  source('Packet', 'public class Packet { private Sensor sensor; public void setSensor(Sensor s){ sensor=s; } public Sensor getSensor(){return sensor;} }');
  source('Score', 'public record Score(int points) {}');
  source('Limit', 'public class Limit { public int high(){return 9;} }');
  source('Scale', 'public class Scale { public int low(){return 2;} }');
  function commit(threshold) {
    source('Monitor', [
      '@org.springframework.stereotype.Service public class Monitor {',
      '  private final Limit limit;',
      '  @org.springframework.beans.factory.annotation.Autowired private Scale scale;',
      '  public Monitor(Limit limit){ this.limit=limit; }',
      '  private boolean excess(int n) { return n >= ' + threshold + '; }',
      '  public Score evaluate(Packet packet) {',
      '    if (packet == null || packet.getSensor().power() == 0) return new Score(0);',
      '    if (packet.getSensor().active()) {',
      '      return excess(packet.getSensor().power()) ? new Score(limit.high()) : new Score(scale.low());',
      '    }',
      '    return new Score(0);',
      '  }',
      '}'
    ].join('\n'));
    git(dir, 'add', 'src');
    git(dir, '-c', 'user.name=dev', '-c', 'user.email=dev@example.org', 'commit', '-qm', 'switch-' + threshold);
    return git(dir, 'rev-parse', 'HEAD').trim();
  }
  const base = commit(17), target = commit(18), fixed = commit(17);
  source('Monitor', 'uncommitted broken worktree');
  writeJson(process.env.REGRESSION_PROJECTS, [{ id: 'charging', repo: dir, catalog: 'fixtures/empty-catalog.json' }]);
  const scope = { projectId: 'charging', base, target, spec };
  const preview = await handleBusiness('preview', scope);
  assert.ok(preview.branches.additions.some(item => item.args[0] === 17 && item.args[1]), JSON.stringify(preview.branches));
  assert.equal(preview.branches.skipped.length, 0);
  assert.ok(preview.branches.decisions.some(d => d.kind === 'BOUNDARY'));
  assert.ok(!JSON.stringify(preview.modelPayload).includes('charging.'));
  await assert.rejects(handleBusiness('preview', { ...scope, spec: { ...spec, beans: ['bad();'] } }));
  await assert.rejects(handleBusiness('draft', { ...scope, previewId: '1'.repeat(64), candidate }), /预览/);
  const draft = await handleBusiness('draft', { ...scope, previewId: preview.previewId, candidate });
  const full = await handleBusiness('supplement', { planId: draft.planId });
  assert.ok(full.code.includes('context.getBean(charging.Monitor.class)'));
  assert.ok(full.code.includes('setSensor('));
  const planId = full.planId;
  await assert.rejects(handleBusiness('execute', { planId, approvedPlan: draft.planId, trustCode: true }), /摘要/);
  await assert.rejects(handleBusiness('execute', { planId, approvedPlan: planId }));
  const run = await handleBusiness('execute', { planId, approvedPlan: planId, trustCode: true });
  assert.ok(run.outcomes.some(o => o.status === 'REGRESSION' && o.source === 'BRANCH'), JSON.stringify(run.outcomes));
  assert.ok(run.base.coverage[0].covered > 0 && run.base.stable && run.target.stable);
  assert.equal(run.base.sourceCount, 6);
  const next = await handleBusiness('reuse', { planId, runId: run.runId, target: fixed, confirmRules: true });
  assert.equal(next.codeHash, full.codeHash);
  const replay = await handleBusiness('execute', { planId: next.planId, approvedPlan: next.planId, trustCode: true });
  assert.ok(replay.outcomes.some(o => o.status === 'RECOVERED'));
  console.log('Development Spring, nested DTO, actual branches and replay passed', run.base.coverage);
  if (!process.argv.includes('--no-browser')) {
    const { workbench } = await import('./workbench.mjs');
    server = workbench().listen(0, '127.0.0.1');
    await once(server, 'listening');
    browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
    const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
    page.setDefaultTimeout(90000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.click('#generated-open');
    await page.click('#bj-open');
    await page.selectOption('#bj-project', 'charging');
    await page.selectOption('#bj-base', base);
    await page.selectOption('#bj-target', target);
    await page.click('#bj-advanced summary');
    await page.fill('#bj-spec', JSON.stringify(spec));
    await page.click('#bj-preview');
    await page.selectOption('#bj-mode','local');
    await page.fill('#bj-candidate', candidate);
    await page.click('#bj-draft');
    await page.click('#bj-add');
    await page.locator('#bj-source').filter({ hasText: 'void branch' }).waitFor();
    assert.ok(await page.isDisabled('#bj-execute'));
    await page.check('#bj-approved');
    const downloaded = page.waitForEvent('download');
    await page.click('#bj-download');
    assert.equal(readFileSync(await (await downloaded).path(), 'utf8'), full.code);
    await page.check('#bj-trust');
    await page.click('#bj-execute');
    await page.locator('#bj-results').filter({ hasText: 'REGRESSION' }).waitFor();
    await page.selectOption('#bj-history', planId + '/' + run.runId);
    await page.click('#bj-restore');
    await page.locator('#bj-status').filter({ hasText: run.runId.slice(0, 12) }).waitFor();
    assert.ok(await page.isDisabled('#bj-execute'));
    assert.ok(await page.evaluate(() => document.querySelector('#bj').scrollWidth <= document.querySelector('#bj').clientWidth + 1));
    if (!(await page.isVisible('#bj-spec'))) await page.click('#bj-advanced summary');
    await page.fill('#bj-spec', '{}');
    assert.ok(await page.isHidden('#bj-source'));
    assert.deepEqual(errors, []);
    console.log('Workbench preview, supplement, download, execution and invalidation passed');
  }
} finally {
  await browser?.close();
  server?.close();
  rmSync(dir, { recursive: true, force: true });
}
