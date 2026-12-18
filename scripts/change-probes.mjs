import { parse } from 'acorn';
import { matches } from './contract-profile.mjs';
import { validatePlan } from './proposal.mjs';

// Local heuristics only. No source, branch literals or observations enter modelInput.
function nodes(program) {
  const all = [], pending = [program];
  while (pending.length) {
    const node = pending.pop();
    all.push(node);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const child of value) if (child?.type) pending.push(child);
      } else if (value?.type) pending.push(value);
    }
  }
  return all.sort((a, b) => a.start - b.start);
}

function comparisons(text, page, fields) {
  const scripts = page ? [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)]
    .map(m => ({ code: m[1], offset: m.index + m[0].indexOf('>') + 1 })) : [{ code: text, offset: 0 }];
  const found = new Map();
  for (const { code, offset } of scripts) {
    const tree = nodes(parse(code, { ecmaVersion: 'latest', sourceType: 'module', locations: true }));
    const firstLine = text.slice(0, offset).split('\n').length;
    const bindings = new Map();
    const branches = new Map();
    const property = n => n?.computed ? n.property?.value : n?.property?.name;
    function inputName(n) {
      if (!n) return;
      if (n.type === 'UnaryExpression' && n.operator === '+') return inputName(n.argument);
      if (n.type === 'CallExpression' && n.callee.name === 'Number') return inputName(n.arguments[0]);
      if (n.type === 'Identifier') return bindings.has(n.name) ? bindings.get(n.name) : n.name;
      if (!page && n.type === 'CallExpression' && property(n.callee) === 'get') return n.arguments[0]?.value;
      if (page && property(n) === 'value') {
        if (property(n.object?.object) === 'elements') return property(n.object);
        if (property(n.object?.callee) === 'querySelector') {
          const selector = n.object.arguments[0]?.value;
          if (selector === 'input' && fields.size === 1) return fields.keys().next().value;
          return /^(?:input)?\[name=["']?([\w-]+)["']?\]$/.exec(selector)?.[1];
        }
      }
    }
    for (const n of tree) {
      if (n.type === 'IfStatement' || n.type === 'ConditionalExpression') {
        // Even when a predicate is unchanged, edits to its true/false branches
        // warrant probing the same threshold. Keep the source local to the diff.
        branches.set(n.test, code.slice(n.test.end, Math.min(n.end, n.test.end + 2048)));
      }
      if (n.type !== 'VariableDeclarator' || n.id.type !== 'Identifier') continue;
      const name = n.id.name;
      bindings.set(name, bindings.has(name) ? undefined : inputName(n.init));
    }
    function condition(n) {
      if (n.type === 'LogicalExpression' && n.operator === '&&') {
        const left = condition(n.left), right = condition(n.right);
        if (left && right && !Object.keys(left).some(k => Object.hasOwn(right, k))) return { ...left, ...right };
      }
      if (n.type !== 'BinaryExpression' || !['===', '==', '!==', '!=', '>', '<', '>=', '<='].includes(n.operator)) return;
      for (const [ref, literal] of [[n.left, n.right], [n.right, n.left]]) {
        const name = inputName(ref);
        const value = literal.type === 'UnaryExpression' && literal.operator === '-' &&
          literal.argument.type === 'Literal' && typeof literal.argument.value === 'number'
          ? -literal.argument.value : literal.type === 'Literal' ? literal.value : undefined;
        if (fields.has(name) && Number.isSafeInteger(value)) {
          const inverse = { '<': '>', '<=': '>=', '>': '<', '>=': '<=' };
          const op = ref === n.left ? n.operator : inverse[n.operator] ?? n.operator;
          return { [name]: { value, op } };
        }
      }
    }
    for (const n of tree) {
      const parts = condition(n);
      if (!parts) continue;
      const key = JSON.stringify([parts, branches.get(n)]);
      if (!found.has(key)) found.set(key, { parts, line: firstLine + n.loc.start.line - 1 });
    }
  }
  return found;
}

export function changeHints(profile, sources) {
  const page = profile.source === 'PAGE';
  const skip = reason => ({ probes: [], reason });
  if (profile.operations.length !== 1) return skip('仅对一个已绑定入口提取分支取值');
  if (sources.some(s => s.length > 1024 * 1024)) return skip('源码过大，跳过分支分析');
  const fields = new Map(profile.operations[0].query.filter(q => q.type === 'integer').map(q => [q.name, q]));
  if (!fields.size) return skip('没有可分析的整数输入');
  try {
    const [before, after] = sources.map(source => comparisons(source.toString(), page, fields));
    const probes = [];
    for (const [side, current, other] of [['TARGET', after, before], ['BASE', before, after]]) {
      for (const [key, { parts, line }] of current) {
        if (other.has(key)) continue;
        const input = {};
        for (const [name, { value }] of Object.entries(parts)) input[name] = value;
        const add = values => {
          if (Object.entries(values).every(([name, v]) => matches(fields.get(name), v)))
            probes.push({ side, line, input: values });
        };
        add(input);
        for (const [name, { value, op }] of Object.entries(parts)) {
          if (/[<>]/.test(op)) for (const delta of [-1, 1]) add({ ...input, [name]: value + delta });
        }
        if (probes.length >= 100) return { probes: probes.slice(0, 100), reason: '仅展示前 100 个候选' };
      }
    }
    return probes.length ? { probes } : skip('没有识别到变化的合法整数比较点');
  } catch {
    return skip('无法解析 JavaScript，未提取变更候选');
  }
}

export function changeGaps({ profile, plan, hints, reuse }) {
  if (!hints || reuse) return;
  const names = profile.operations[0].query.map(q => q.name);
  const signature = input => JSON.stringify(names.map(name => input[name]));
  const seen = new Set(plan.cases.map(c => signature(c.input)));
  const missing = [];
  for (const probe of hints.probes) {
    const entries = Object.entries(probe.input);
    if (plan.cases.some(c => entries.every(([k, v]) => c.input[k] === v))) continue;
    const input = { ...plan.cases[0].input, ...probe.input };
    if (seen.has(signature(input))) continue;
    seen.add(signature(input));
    missing.push({ ...probe, input });
  }
  return { reason: hints.reason, missing: missing.length, additions: missing.slice(0, 24 - plan.cases.length) };
}

export function supplementChanges(snapshot) {
  const { planId, plan, profile, hints } = snapshot;
  const gaps = changeGaps(snapshot);
  if (!planId || !gaps?.additions.length) throw Error('没有可补充的变更取值或计划已满');
  const ids = new Set(plan.cases.map(c => c.id));
  let serial = 0;
  const added = gaps.additions.map(({ side, line, input }) => {
    let id;
    do { id = 'TC-CHANGE-' + ++serial; } while (ids.has(id));
    ids.add(id);
    const boundary = profile.operations[0].query.some(q => Object.hasOwn(input, q.name) &&
      [q.minimum, q.maximum].includes(input[q.name]));
    return { id, input, operation: 0, kind: boundary ? 'boundary' : 'normal', priority: 'P1',
      title: (side === 'TARGET' ? '目标' : '基线') + '第 ' + line + ' 行比较条件补测',
      risk: '本地静态分析推测的分支输入，请确认映射和组合。预期仍按独立规则或契约判断。' };
  });
  return { version: 1, source: 'SUPPLEMENT', parentPlanId: planId, profile, hints,
    reason: '按两版比较条件补充 ' + added.length + ' 条输入，保留原用例',
    plan: validatePlan(profile, { ...plan, cases: [...plan.cases, ...added] }) };
}
