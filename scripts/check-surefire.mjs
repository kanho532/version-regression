import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PlanStore } from './plans.mjs';
import { history } from './history.mjs';
import { importReports, parseReport, importDocuments } from './surefire.mjs';

const folder = mkdtempSync(join(tmpdir(), 'surefire-'));
const store = new PlanStore(join(folder, 'plans'));
const options = { store, directory: join(folder, 'runs') };
const sha = 'a'.repeat(40);
const cases = ['A', 'B', 'C'].map(id => ({ id, title: id, revision: 1, types: [id] }));
const draft = store.draft({ targetSha: sha, recommendations: cases.map(item => ({ ...item, caseId: item.id })) }, { cases });
const { planId } = store.confirm(draft.planId);
const xml = join(folder, 'TEST-Order.xml');
writeFileSync(xml, '<testsuites><testsuite><testcase classname="Order" name="pay"/>' +
  '<testcase classname="Order" name="total"><failure message="wrong &amp; low"/></testcase>' +
  '<testcase classname="Other" name="unused"><skipped/></testcase></testsuite></testsuites>');
const input = { planId, sha, executionId: 'build-1', bindings: { A: 'Order#pay', B: 'Order#total' }, files: [xml, xml] };
const preview = importDocuments({ ...input, preview: true, documents: [
  Buffer.from('<testsuite><testcase classname="Order" name="pay"/></testsuite>')
] }, options);
assert.deepEqual(preview.tests, [{ test: 'Order#pay', status: 'PASS' }]);
assert.equal(preview.cases.length, 3);
assert.equal(history(options).reports.length, 0);
const first = importReports(input, options);
assert.deepEqual(first.counts, { PASS: 1, FAIL: 1, ERROR: 0, SKIPPED: 0, MISSING: 1 });
assert.equal(first.unmatched[0].status, 'SKIPPED');
assert.equal(importReports({ ...input, files: [xml] }, options).runId, first.runId);
assert.equal(history(options).reports.length, 1);
assert.equal(history(options).reports[0].items[1].result.error, 'wrong & low');
assert.throws(() => importReports({ ...input, sha: 'b'.repeat(40) }, options), /mismatch/);
assert.throws(() => importReports({ ...input, bindings: { A: 'Order#pay', B: 'Order#pay' } }, options), /ambiguous/);
assert.throws(() => parseReport('<!DOCTYPE testsuite><testsuite/>'), /DOCTYPE/);
assert.throws(() => parseReport('<testsuite><testcase/>'), /named/);
writeFileSync(xml, '<testsuite><testcase classname="Order" name="pay"><error/></testcase></testsuite>');
assert.throws(() => importReports(input, options), /already used/);
assert.equal(importReports({ ...input, executionId: 'build-2' }, options).counts.ERROR, 1);
assert.equal(history(options).reports.length, 2);
console.log('Surefire import, binding, deduplication, conflicts and history verified.');
