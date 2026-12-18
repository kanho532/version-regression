import './junit-freeze.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { root } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';
import { freezeJUnit, recognizeJUnit } from './junit-design.mjs';

// Check the portable, redacted artifacts without fetching upstream, calling a
// model or executing any code from those projects. The full verifier also
// requires the original per-run records, model traces and Git repositories.
const folder = join(root, 'fixtures/junit-study');
const ids = readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory());
assert.ok(ids.length >= 2);
const digest = value => fingerprint(JSON.stringify(value, null, 2) + '\n');
for (const { name } of ids) {
  const read = file => readFileSync(join(folder, name, file), 'utf8').replaceAll('\r\n', '\n');
  const evidence = JSON.parse(read('evidence.json'));
  const { spec, protocol, first, second, requests, model } = evidence;
  assert.equal(digest(spec), protocol.specHash);
  assert.equal(digest(protocol), evidence.protocolHash);
  const profile = { spec };
  const { plan } = recognizeJUnit(profile, JSON.stringify(evidence.proposal));
  const empty = { names: [], decisions: [] };
  const generated = freezeJUnit({ profile, plan, model }, [empty, empty]);
  assert.equal(evidence.branches.added, 0, '分支补测需要原始 Git 仓库进行完整复核');
  assert.equal(generated.code, read('GeneratedRegressionTest.java'));
  assert.equal(generated.codeHash, evidence.codeHash);
  assert.equal(requests.at(-1).outcome, 'ACCEPTED');
  assert.ok(requests.slice(0, -1).every(t => t.outcome === 'PROVIDER_ERROR'));
  assert.equal(new Set(requests.map(t => t.attempts[0].requestHash)).size, 1);
  const sides = [...first.sides, ...second.sides];
  assert.deepEqual(sides.map(s => s.sha), [protocol.base, protocol.head, protocol.head, protocol.fixed]);
  assert.deepEqual(sides[1].rows, sides[2].rows);
  assert.equal(new Set(sides.map(s => s.testSetHash)).size, 1);
  for (const side of sides) {
    assert.equal(side.xmlHashes.length, 2);
    assert.deepEqual(side.rows.map(r => r.test).sort(), generated.cases.map(c => 'GeneratedRegressionTest#' + c.name + '()').sort());
    assert.ok(side.rows.every(r => ['PASS', 'FAIL'].includes(r.status)));
  }
  console.log(name, { methods: generated.cases.length,
    failuresBySide: sides.map(s => s.rows.filter(r => r.status === 'FAIL').length) });
}
