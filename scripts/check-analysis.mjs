import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { createFixture } from './create-fixture.mjs';
import { analyze, git, writeJson } from './runtime.mjs';

const repo = createFixture();
const report = analyze(repo, 'baseline', 'defect');
assert.deepEqual(report.changes.map(({ type, kind }) => [type, kind]),
  [['demo.order.DiscountPolicy', 'MODIFIED']]);
assert.equal(report.targetSha, git(repo, 'rev-parse', 'defect').trim());
const total = report.changes[0].methods[0];
assert.equal(total.signature, 'total(BigDecimal, int)');
assert.deepEqual([total.before.startLine, total.after.endLine], [7, 11]);
assert.equal(report.baseSha, git(repo, 'rev-parse', 'baseline').trim());
assert.notEqual(report.targetSha, git(repo, 'rev-parse', 'HEAD').trim());

const browserCase = report.recommendations.find(({ caseId }) => caseId === 'TC-ROUND');
assert.ok(browserCase.methodPaths.some(r => r.side === 'TARGET' &&
  r.calls.map(c => c.to.signature).join('/') === 'place(BigDecimal, int)/total(BigDecimal, int)'));
assert.ok(browserCase?.reasons.some(({ side, path }) =>
  side === 'TARGET' && path.map((edge) => edge.to).join(',') === 'demo.order.CheckoutService,demo.order.DiscountPolicy'));
assert.deepEqual(report.fileBaseline, []);
assert.deepEqual(report.recommendations.map(({ caseId }) => caseId).sort(), ['TC-NORMAL', 'TC-ROUND']);
assert.ok(report.unboundTypes.includes('demo.order.DiscountPolicy'));

const shallow = analyze(repo, 'baseline', 'defect', 1);
assert.ok(!shallow.recommendations.some(({ caseId }) => caseId === 'TC-ROUND'));
assert.ok(shallow.impacts.some(({ depthLimited }) => depthLimited));

const replacement = analyze(repo, 'fixed', 'replacement');
assert.ok(replacement.removedTypes.includes('demo.order.DiscountPolicy'));
assert.ok(replacement.impacts.some(({ seed, affectedType, side, distance }) =>
  seed === 'demo.order.DiscountPolicy' && affectedType === 'demo.order.CheckoutServer'
    && side === 'BASE' && distance === 2));
assert.ok(!replacement.impacts.some(({ seed, side }) =>
  seed === 'demo.order.DiscountPolicy' && side === 'TARGET'));

const clean = analyze(repo, 'defect', 'defect');
assert.deepEqual(clean.files, []);
assert.deepEqual(clean.recommendations, []);

const serverFile = 'src/main/java/demo/order/CheckoutServer.java';
writeFileSync(join(repo, serverFile), 'uncommitted invalid source');
assert.deepEqual(analyze(repo, report.baseSha, report.targetSha), report);
git(repo, 'add', '--', serverFile);
git(repo, '-c', 'commit.gpgSign=false', 'commit', '-m', 'Produce unparseable checkout source');
const incomplete = analyze(repo, 'replacement', 'HEAD');
assert.ok(incomplete.diagnostics.target.some((item) => item.includes('Parse failed: ' + serverFile)));
assert.ok(incomplete.changes.some(({ type, kind }) =>
  type === 'demo.order.CheckoutServer' && kind === 'UNKNOWN'));
assert.ok(!incomplete.removedTypes.includes('demo.order.CheckoutServer'));
assert.deepEqual(incomplete.changes.find(c => c.type === 'demo.order.CheckoutServer').methods, []);

writeJson(join(repo, '..', 'analysis.json'), report);
writeJson(join(repo, '..', 'replacement-analysis.json'), replacement);
console.log('Verified two-commit analysis, depth limit, deleted type, parse failure, and workspace isolation.');
console.log('Reports: ' + join(repo, '..'));
