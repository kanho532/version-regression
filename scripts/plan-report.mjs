import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './runtime.mjs';
import { studyData } from './study-report.mjs';
import { PlanStore } from './plans.mjs';
import { applyExactRules } from './exact-rule.mjs';
import { candidateSchema } from './proposal.mjs';
import { modelInput, recognizePlan } from './contract-planner.mjs';
import { reviewContract } from './contract-review.mjs';

const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const json = value => JSON.stringify(value, null, 2);
const raw = (label, value) => '<details><summary>' + label + '</summary><pre>' + escape(value) + '</pre></details>';
const download = (name, label, value) => '<a download="' + name + '" href="data:application/json;charset=utf-8,' +
  encodeURIComponent(value) + '">' + label + ' ↓</a>';

export function planReport() {
  const folder = join(root, 'fixtures/business-study');
  const { results: [run] } = studyData({ fault: 'P3' });
  const { profile } = new PlanStore(join(folder, 'evidence/contract-plans')).read(run.planId);
  const { trace, result } = JSON.parse(readFileSync(join(folder, 'parking.json'), 'utf8'));
  const candidate = trace.replies[0];
  assert.deepEqual(modelInput(profile), modelInput(result.profile));
  const plan = recognizePlan(profile, candidate).plan;
  assert.deepEqual(plan, result.plan);
  const compiled = reviewContract({ version: 1, profile, plan }, profile);
  const spec = { rules: [{ id: 'RESERVATIONS-1', path: '/parking/availability', field: 'freeSpaces',
    constant: 110, coefficients: { hour: -2 } }] };
  const enhanced = applyExactRules(profile, json(spec));
  const revised = reviewContract({ version: 1, profile: enhanced, plan }, enhanced);
  const items = compiled.cases.map((item, i) => {
    const matches = run.rows.filter(row => row.origin.model === item.id);
    assert.equal(matches.length, 1);
    const row = matches[0], { expected } = revised.cases[i].oracle.exact[0];
    assert.deepEqual(item.input, row.input);
    const samples = ['base', 'baseRepeat', 'target', 'repeat'].map(name => row.observed[name]);
    assert.ok(samples.every(s => s.status === 'PASS' && Number.isInteger(s.value)));
    const [a, b, c, d] = samples.map(s => s.value);
    assert.ok(a === expected && b === a && c === d);
    assert.equal(c !== expected, row.verdict === 'MISSED');
    return { item, expected, a, b, c, d, row };
  });
  const misses = items.filter(test => test.c !== test.expected);
  assert.equal(misses.length, 1);
  const [{ item, row, expected, a, c }] = misses;
  assert.deepEqual([item.input.hour, a, c], [23, 64, 65]);
  const schema = json(candidateSchema(profile));
  const rows = items.map(({ item, expected, a, b, c, d }) => `<tr class="${c !== expected ? 'issue' : ''}">
    <th scope="row">${escape(item.id)} <small>${item.priority}</small></th><td>${item.input.hour} 时</td>
    <td>${a} / ${b}</td><td>${c} / ${d}</td><td>符合</td><td>${expected}</td><td>${c === expected ? '一致' : '多报 1 个'}</td></tr>`).join('');
  const template = readFileSync(join(root, 'web/plan-report.html'), 'utf8');
  const parts = {
    rows, purpose: escape(plan.objective), caseId: item.id, expected, a, c, runCase: row.id,
    step: escape(item.steps[0].method + ' ' + item.steps[0].resource),
    risk: escape(item.risk), pre: escape(item.preconditions.join('，')), cleanup: escape(item.cleanup.instruction),
    model: escape(result.model), tokens: result.usage.total_tokens.toLocaleString('en-US'),
    downloads: download('candidate.json', '模型原稿', candidate) + download('candidate.schema.json', 'JSON Schema', schema) +
      download('rules.json', '独立规则', json(spec)),
    details: raw('01　送给模型的字段', json(modelInput(profile))) + raw('02　模型的完整回复正文', candidate) +
      raw('03　候选规范 · JSON Schema Draft 7', schema) +
      raw('04　按原契约编译的五条模型用例', json(compiled.cases)) +
      raw('05　按独立规则重新计算的五条清单', json(revised.cases)) +
      raw('06　归档编号与原始观察摘要', json({ traceId: result.traceId, planId: run.planId,
        runId: run.runId, versions: run.versions, observations: items.map(t => t.row) }))
  };
  return template.replace(/{{(\w+)}}/g, (_, key) => {
    assert.ok(Object.hasOwn(parts, key));
    return String(parts[key]);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2] || 'plan-example.html';
  if (!/\.html$/i.test(file)) throw Error('请指定新 HTML 文件名');
  writeFileSync(file, planReport(), { flag: 'wx' });
  console.log(file);
}
