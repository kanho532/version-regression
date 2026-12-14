import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { root, run } from './runtime.mjs';
import { fingerprint } from './plan-format.mjs';
import { validatePlan } from './contract-planner.mjs';
import { inputCoverage, supplement } from './input-coverage.mjs';

export const experiment = 'business-pair-v1';
export const folder = join(root, '.local', experiment);
export const ticketRules = { rules: [{ id: 'MUSEUM-PRICE-1', form: 'ticketPrice', output: 'total',
  constant: 0, coefficients: { adult: 50, child: 20 } }] };
const openapi = {
  openapi: '3.0.3', info: { title: 'Parking availability', version: '1.0' },
  paths: { '/parking/availability': { get: {
    parameters: [{ name: 'hour', in: 'query', required: true, schema: { type: 'integer', minimum: 0, maximum: 23 } }],
    responses: { 200: { description: 'One hour in the capacity forecast', content: {
      'application/json': { schema: { type: 'object', required: ['freeSpaces'],
        properties: { freeSpaces: { type: 'integer', minimum: 0, maximum: 120 } } } }
    } } }
  } } }
};

function parking(expression) {
  return { 'openapi.json': JSON.stringify(openapi, null, 2) + '\n', 'parking.mjs': [
    'export default function availability(req, res) {',
    '  const url = new URL(req.url, "http://localhost");',
    '  if (req.method !== "GET" || url.pathname !== "/parking/availability") return res.writeHead(404).end();',
    '  const hour = Number(url.searchParams.get("hour"));',
    '  const reserved = 10 + 2 * hour;',
    '  const free = 120 - reserved;',
    '  res.setHeader("Content-Type", "application/json");',
    '  res.end(JSON.stringify({ freeSpaces: ' + expression + ' }));',
    '}'
  ].join('\n') + '\n' };
}

function museum(expression) {
  return { 'tickets.html': [
    '<!doctype html><html lang="zh"><meta charset="utf-8"><title>博物馆票价</title>',
    '<form id="ticketPrice">',
    '<label>成人票<input name="adult" type="number" min="0" max="10"></label>',
    '<label>儿童票<input name="child" type="number" min="0" max="6"></label>',
    '<button type="submit" id="estimate">计算</button><output id="total"></output></form>',
    '<script>document.forms[0].onsubmit = e => {',
    '  e.preventDefault();',
    '  const adult = e.target.elements.adult.valueAsNumber;',
    '  const child = e.target.elements.child.valueAsNumber;',
    '  const charge = 10 * (adult * 5 + child * 2);',
    '  document.getElementById("total").value = String(' + expression + ');',
    '};</script></html>'
  ].join('\n') + '\n' };
}

const projects = {
  parking: { base: parking('free'), P1: parking('hour === 0 ? -1 : free'),
    P2: parking('hour === 7 ? String(free) : free'), P3: parking('hour === 23 ? free + 1 : free') },
  museum: { base: museum('charge'), M1: museum('adult === 10 ? charge - 50 : charge'),
    M2: museum('adult === 3 && child === 0 ? 0 : charge'), M3: museum('adult && child ? charge + 10 : charge') }
};

export function triggers(fault, { hour, adult, child }) {
  return { P1: hour === 0, P2: hour === 7, P3: hour === 23, M1: adult === 10,
    M2: adult === 3 && child === 0, M3: adult > 0 && child > 0 }[fault];
}

// Create immutable Git objects without checking files out, invoking hooks or running application code.
export function assemble(key) {
  const project = projects[key];
  mkdirSync(folder, { recursive: true });
  const repo = mkdtempSync(join(folder, key + '-'));
  const env = { ...process.env };
  for (const role of ['AUTHOR', 'COMMITTER']) {
    env['GIT_' + role + '_NAME'] = 'Regression study';
    env['GIT_' + role + '_EMAIL'] = 'study@example.invalid';
    env['GIT_' + role + '_DATE'] = '2026-01-01T00:00:00+0000';
  }
  const git = (args, input) => run('git', args, { cwd: repo, input, env }).trim();
  git(['init', '-q', '--object-format=sha1', '--initial-branch=main']);
  const versions = {};
  for (const [id, files] of Object.entries(project)) {
    const entries = Object.entries(files).map(([path, source]) =>
      '100644 blob ' + git(['hash-object', '-w', '--stdin'], source) + '\t' + path);
    const tree = git(['mktree'], entries.join('\n') + '\n');
    const parent = id === 'base' ? [] : ['-p', versions.base];
    const sha = git(['commit-tree', tree, '--no-gpg-sign', ...parent, '-m', key + '-' + id]);
    git(['update-ref', 'refs/heads/' + (id === 'base' ? 'main' : id), sha]);
    versions[id] = sha;
  }
  return { repo, versions, close: () => rmSync(repo, { recursive: true, force: true }) };
}

export function grid(profile) {
  const inputs = profile.operations[0].query;
  const cases = Array.from({ length: 8 }, (_, i) => {
    const input = Object.fromEntries(inputs.map(q => [q.name, q.minimum + Math.round(i * (q.maximum - q.minimum) / 7)]));
    return { id: 'TC-R' + i, title: '等距输入 ' + i, risk: '数值区间取样', operation: 0, input,
      priority: 'P1', kind: i === 0 || i === 7 ? 'boundary' : 'normal' };
  });
  return validatePlan(profile, { objective: '等距对照', cases });
}

export function strategies(profile, model) {
  const result = { grid: grid(profile) };
  if (!model) return result;
  result.model = validatePlan(profile, model);
  const original = { profile, plan: result.model, planId: fingerprint(JSON.stringify(model)) };
  result.combined = inputCoverage(profile, model.cases).available ? supplement(original).plan : result.model;
  assert.deepEqual(result.combined.cases.slice(0, model.cases.length), model.cases);
  return result;
}

export const keys = Object.keys(projects);
export const faults = key => Object.keys(projects[key]).filter(id => id !== 'base');

export const pinned = {
  parking: { base: '4d0fb8d9cdbb89015a291d6856475d5e8309c386', P1: 'e77aef3269f33d24866afc99af405f8a3a56dc54',
    P2: 'c21e60f40c6983f1fba6325ed4e30e572cddb61c', P3: '1510d61f1a2af8f9dc9709e457d9ea06f19aa9f8' },
  museum: { base: '6f1af31c28d5aa8f2f2c976785e338f7b0ae2808', M1: 'a9371f80ef3c287cfcd6b7b04159d26e6e7b6f22',
    M2: '23638d8741dcd562f3d1fabe252d25e32289e1d2', M3: '151b707f68c25b3d3c5fc3d1f733f6faeb24f553' }
};
