import { parse } from 'acorn';
import { fingerprint } from './plan-format.mjs';

// A small expression language shared by independent requirements and *input*
// search. Never use a production expression to calculate an assertion.
function integer(n) {
  if (!Number.isSafeInteger(n)) throw Error('非安全整数或除零');
  return n;
}

export function expression(text, names, constants = new Set()) {
  if (text.length > 2000) throw Error('表达式过长');
  const tree = parse('(' + text + '\n)', { ecmaVersion: 2022 }).body;
  if (tree.length !== 1 || !tree[0].expression) throw Error('需要单个表达式');
  function compile(n) {
    if (n.type === 'Literal' && ['number', 'boolean', 'string'].includes(typeof n.value)) {
      if (typeof n.value === 'number') constants.add(integer(n.value));
      return () => n.value;
    }
    if (n.type === 'Identifier' && names.includes(n.name)) {
      const i = names.indexOf(n.name);
      return args => args[i];
    }
    if (n.type === 'ConditionalExpression') {
      const test = compile(n.test), yes = compile(n.consequent), no = compile(n.alternate);
      return args => test(args) ? yes(args) : no(args);
    }
    if (n.type === 'UnaryExpression') {
      const x = compile(n.argument);
      if (n.operator === '!') return a => !x(a);
      if (n.operator === '-') return a => -integer(x(a));
      if (n.operator === '~') return a => ~integer(x(a));
    }
    if (n.type === 'BinaryExpression' || n.type === 'LogicalExpression') {
      const l = compile(n.left), r = compile(n.right);
      switch (n.operator) {
        case '&&': return a => l(a) && r(a);
        case '||': return a => l(a) || r(a);
        case '==': case '===': return a => l(a) === r(a);
        case '!=': case '!==': return a => l(a) !== r(a);
        case '>': return a => l(a) > r(a);
        case '>=': return a => l(a) >= r(a);
        case '<': return a => l(a) < r(a);
        case '<=': return a => l(a) <= r(a);
        case '+': return a => {
          const x = l(a), y = r(a);
          return typeof x === 'string' || typeof y === 'string' ? String(x) + y : integer(integer(x) + integer(y));
        };
        case '-': return a => integer(integer(l(a)) - integer(r(a)));
        case '*': return a => integer(integer(l(a)) * integer(r(a)));
        case '/': return a => integer(Math.trunc(integer(l(a)) / integer(r(a))));
        case '%': return a => integer(integer(l(a)) % integer(r(a)));
        case '&': return a => integer(l(a)) & integer(r(a));
        case '|': return a => integer(l(a)) | integer(r(a));
        case '^': return a => integer(l(a)) ^ integer(r(a));
      }
    }
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && !n.callee.computed) {
      const method = n.callee.property.name, params = n.arguments.map(compile);
      if (n.callee.object.name === 'Math' && ['min', 'max', 'abs'].includes(method))
        return a => integer(Math[method](...params.map(p => integer(p(a)))));
      const value = compile(n.callee.object);
      if (method === 'equals' && params.length === 1) return a => value(a) === params[0](a);
      if (method === 'length' && !params.length) return a => integer(value(a).length);
      if ((method === 'charAt' && params.length === 1) || (method === 'substring' && [1, 2].includes(params.length)))
        return a => {
          const s = value(a), start = integer(params[0](a));
          const end = method === 'charAt' ? start + 1 : params.length === 2 ? integer(params[1](a)) : s.length;
          if (typeof s !== 'string' || start < 0 || end < start || end > s.length) throw Error('字符串索引越界');
          return s.substring(start, end);
        };
    }
    throw Error('不支持表达式节点 ' + (n.operator ?? n.name ?? n.type));
  }
  return compile(tree[0].expression);
}

function domain(field, constants) {
  if (field.values) return field.values;
  if (field.type === 'boolean') return [false, true];
  const { min, max } = field;
  const points = new Set([min, max, Math.floor((min + max) / 2)]);
  for (const v of [0, min, max, ...constants]) {
    for (const n of [v, -v]) for (const k of [n, n - 1, n + 1]) if (k >= min && k <= max) points.add(k);
  }
  if (max - min <= 64) for (let i = min; i <= max; i++) points.add(i);
  return [...points];
}

function samples(fields, constants) {
  const domains = fields.map(f => domain(f, constants));
  const size = domains.reduce((p, d) => p * d.length, 1);
  let seed = 1979;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0);
  return Array.from({ length: Math.min(size, 12000) }, (_, i) => domains.map((d, index) => {
    if (size > 12000) {
      const f = fields[index];
      if (i % 4 === 3 && f.min != null) return f.min + random() % (f.max - f.min + 1);
      return d[Math.floor(random() / 4294967296 * d.length)];
    }
    const v = d[i % d.length];
    i = Math.floor(i / d.length);
    return v;
  }));
}

const key = d => fingerprint(JSON.stringify([d.condition, d.guards, d.context]));

export function analyzeDecisions(inventories, fields, existing = [], capacity = 12) {
  const constants = new Set(), checks = [], skipped = [];
  const targetAt = new Map(), pairs = [];
  for (const i of [1, 0]) {
    const side = i ? 'TARGET' : 'BASE';
    const { names, decisions } = inventories[i];
    const other = new Set(inventories[1 - i].decisions.map(key));
    for (const [index, d] of decisions.entries()) {
      const changed = !other.has(key(d));
      if (!changed && !i) continue;
      const evidence = { side, changed, line: d.line, condition: d.condition, guards: d.guards };
      try {
        const guard = d.guards.map(s => expression(s, names, constants));
        const test = expression(d.condition, names, constants);
        if (changed && i) targetAt.set(index, checks.length);
        if (changed && !i && targetAt.has(index) && decisions.length === inventories[1].decisions.length)
          pairs.push({ base: checks.length, target: targetAt.get(index) });
        checks.push({ evidence, evaluate(args) {
          if (guard.every(fn => fn(args))) return test(args);
        } });
      } catch (e) {
        skipped.push({ ...evidence, reason: e.message });
      }
    }
  }
  const points = samples(fields, constants);
  function hits(args) {
    const set = [], values = [];
    for (const [i, check] of checks.entries()) {
      try {
        const outcome = check.evaluate(args);
        values[i] = outcome;
        if (typeof outcome === 'boolean') set.push(i * 2 + Number(outcome));
      } catch { /* Not evaluable on this input. */ }
    }
    // True and false on each side separately can miss a shifted boundary.
    // Pair by traversal position only as a search heuristic, never as a verdict.
    for (const [j, { base, target }] of pairs.entries()) {
      if (typeof values[base] === 'boolean' && typeof values[target] === 'boolean' && values[base] !== values[target])
        set.push(2 * (checks.length + j) + Number(values[target]));
    }
    return set;
  }
  const covered = new Set(existing.flatMap(hits));
  const prior = covered.size;
  const candidates = points.map(args => ({ args, hits: hits(args) }));
  const additions = [];
  while (additions.length < capacity) {
    let best = 0, selected;
    for (const item of candidates) {
      let score = 0;
      for (const h of item.hits) if (!covered.has(h))
        score += h >= 2 * checks.length ? 12 : checks[h >> 1].evidence.changed ? 4 : 1;
      if (score > best) { best = score; selected = item; }
    }
    if (!selected) break;
    const gain = selected.hits.filter(h => !covered.has(h));
    gain.forEach(h => covered.add(h));
    additions.push({ args: selected.args, gain });
  }
  const decisions = checks.map((check, i) => ({ ...check.evidence,
    outcomes: [false, true].filter(b => covered.has(i * 2 + Number(b))) }));
  return { decisions, pairs, skipped, searched: points.length, prior, projected: covered.size, additions };
}
