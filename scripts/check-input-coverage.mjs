import assert from 'node:assert/strict';
import { inputCoverage, supplement } from './input-coverage.mjs';
import { validatePlan } from './contract-planner.mjs';
import { profile, subjects } from './scalar-protocol.mjs';
import { read } from './scalar-evidence.mjs';

const op = { path: '/search', query: [
  { name: 'limit', type: 'integer', required: true, minimum: 1, maximum: 3 },
  { name: 'sort', type: 'string', required: true, enum: ['time', 'price', 'time'] },
  { name: 'local', type: 'boolean', required: false },
  { name: 'term', type: 'string', required: true }
] };
const original = { planId: 'a'.repeat(64), profile: { operations: [op] }, plan: { objective: '搜索',
  cases: [{ id: 'TC-AUTO-1', title: '首条', risk: '分页', priority: 'P1', kind: 'normal', operation: 0,
    input: { limit: 2, sort: 'price', local: false, term: 'book' } }] } };
const before = structuredClone(original);
const draft = supplement(original);
assert.deepEqual(original, before);
assert.deepEqual(validatePlan(draft.profile, draft.plan), draft.plan);
assert.equal(draft.plan.cases.length, 6);
assert.deepEqual(draft.plan.cases[0], original.plan.cases[0]);
assert.ok(draft.plan.cases.some(item => !Object.hasOwn(item.input, 'local')));
assert.ok(draft.plan.cases.some(item => item.input.local === true));
assert.deepEqual(inputCoverage(draft.profile, draft.plan.cases), {
  total: 8, covered: 8, available: 0, gaps: [], unmeasured: [{ operation: 0, parameter: 'term' }]
});
assert.throws(() => supplement({ ...draft, planId: 'b'.repeat(64) }), /没有可补充/);
assert.throws(() => supplement({ ...original, reuse: {} }), /非复用/);

const many = structuredClone(original);
many.profile.operations = Array.from({ length: 12 }, (_, i) => ({ ...op, path: '/search-' + i }));
many.plan.cases = many.profile.operations.map((_, operation) => ({ ...original.plan.cases[0], operation, id: 'TC-' + operation }));
const limited = supplement(many);
assert.equal(limited.plan.cases.length, 24);
assert.equal(new Set(limited.plan.cases.slice(12).map(c => c.operation)).size, 12);
assert.equal(inputCoverage(limited.profile, limited.plan.cases).available, 0);
assert.throws(() => supplement({ ...limited, planId: 'c'.repeat(64) }), /预算/);

const metric = inputCoverage({ operations: [{ query: [{ name: 'n', type: 'integer', required: true,
  minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }] }] }, []);
assert.equal(metric.total, 8);
assert.ok(metric.gaps.every(g => Number.isSafeInteger(g.value)));
const frozen = read('calendar');
const calendar = profile(subjects.calendar);
const diagnostic = inputCoverage(calendar, frozen.plan.cases);
assert.ok(diagnostic.gaps.some(g => g.value === 2050));
assert.equal(diagnostic.available, 0);
assert.throws(() => supplement({ ...frozen, profile: calendar, planId: 'd'.repeat(64) }), /预算/);
console.log('Verified probes, budget, fair allocation, frozen holdout, omitted optional fields and immutable plans.');
