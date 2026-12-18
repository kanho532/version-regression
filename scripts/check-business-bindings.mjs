import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { git } from './runtime.mjs';
import { businessScope, freezeBusiness, previewBusiness } from './business-junit-design.mjs';
import { recognizeJUnit } from './junit-design.mjs';

const dir = mkdtempSync(join(tmpdir(), 'binding-check-'));
try {
  git(dir, 'init', '-q');
  mkdirSync(join(dir, 'src/main/java/dev'), { recursive: true });
  for (const n of [41, 42]) {
    writeFileSync(join(dir, 'src/main/java/dev/Route.java'), [
      'package dev; public class Route {',
      '  private int width; public Route(int w) {width=w;}',
      '  public boolean open(){return width >= ' + n + ';}',
      '  public static boolean blank(String value) { if (value == null || value.isEmpty()) return true; return false; }',
      '  public static String notice(){return "ready";}',
      '}'
    ].join('\n'));
    git(dir, 'add', 'src');
    git(dir, '-c', 'user.name=development', '-c', 'user.email=dev@example.org', 'commit', '-qm', 'route' + n);
  }
  const common = { type: 'dev.Route', concept: '开发验证', requirement: '独立输入断言', count: 1, returns: 'boolean' };
  function check(config, args) {
    const { profile, inventories } = businessScope(dir, 'HEAD~1', 'HEAD', { ...common, ...config });
    const { plan } = recognizeJUnit(profile, JSON.stringify({ objective: '对象绑定',
      methods: [{ risk: '低边界', code: '@Test void testRoute() { assertEquals(EXPECTED, Subject.call(' + args + ')); }' }] }));
    assert.equal(JSON.stringify(profile), JSON.stringify(businessScope(dir, 'HEAD~1', 'HEAD', profile.spec).profile));
    const { branches } = previewBusiness({ profile, inventories });
    assert.equal(branches.skipped.length, 0, JSON.stringify(branches.skipped));
    return freezeBusiness({ plan, profile }, inventories);
  }
  const a = check({ mode: 'INSTANCE', method: 'open', args: [], receiver: { type: 'dev.Route', create: ['size'], properties: ['width'] },
    fields: [{ name: 'size', type: 'int', min: 0, max: 90 }], expected: 'size >= 41' }, '0');
  assert.ok(a.branches.additions.some(c => c.args[0] === 41));
  assert.ok(a.code.includes('new dev.Route(0)'));
  const b = check({ method: 'blank', fields: [{ name: 's', type: 'String', values: ['', 'q'] }], expected: 's == ""' }, '"q"');
  assert.ok(b.branches.additions.some(c => c.args[0] === ''));
  const c = check({ method: 'notice', fields: [], returns: 'String', expected: '"ready"' }, '');
  assert.ok(c.code.includes('dev.Route.notice()'));
  console.log('Instance, null guard, string predicate and no-argument call passed');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
