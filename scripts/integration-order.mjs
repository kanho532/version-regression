import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
import { java, root, run } from './runtime.mjs';

// Finish the transpose first so suppliers precede clients in the second pass.
function components(nodes, out, incoming) {
  const seen = new Set();
  const finish = [];
  for (const start of nodes) {
    if (seen.has(start)) continue;
    seen.add(start);
    const stack = [[start, incoming.get(start).values()]];
    while (stack.length) {
      const [node, iterator] = stack.at(-1);
      const next = iterator.next();
      if (next.done) {
        finish.push(node);
        stack.pop();
      } else if (!seen.has(next.value)) {
        seen.add(next.value);
        stack.push([next.value, incoming.get(next.value).values()]);
      }
    }
  }
  const groups = [];
  for (const start of finish.reverse()) {
    if (!seen.delete(start)) continue;
    const group = [start];
    for (const node of group) {
      for (const target of out.get(node).keys()) if (seen.delete(target)) group.push(target);
    }
    groups.push(group.sort());
  }
  return groups;
}

// State mask contains classes still to integrate. Choosing i now incurs one
// forward reference for each supplier that will only be integrated later.
function exact(nodes, out) {
  const masks = nodes.map(n => nodes.reduce((bits, m, i) => out.get(n).has(m) ? bits | (1 << i) : bits, 0));
  const size = 1 << nodes.length;
  const bits = new Uint8Array(size);
  const cost = new Uint16Array(size);
  const choice = new Uint8Array(size);
  for (let mask = 1; mask < size; mask++) {
    bits[mask] = bits[mask >> 1] + (mask & 1);
    cost[mask] = 65535;
    for (let i = 0; i < nodes.length; i++) {
      if (!(mask & (1 << i))) continue;
      const rest = mask ^ (1 << i);
      const total = cost[rest] + bits[masks[i] & rest];
      if (total < cost[mask]) {
        cost[mask] = total;
        choice[mask] = i;
      }
    }
  }
  const result = [];
  for (let mask = size - 1; mask; mask ^= 1 << choice[mask]) result.push(nodes[choice[mask]]);
  return result;
}

function greedy(nodes, out, incoming) {
  const left = new Set(nodes);
  const degree = new Map(nodes.map(n => [n, [...out.get(n).keys()].filter(m => left.has(m)).length]));
  const result = [];
  while (left.size) {
    let best;
    for (const n of left) if (best === undefined || degree.get(n) < degree.get(best)) best = n;
    result.push(best);
    left.delete(best);
    for (const n of incoming.get(best)) if (left.has(n)) degree.set(n, degree.get(n) - 1);
  }
  return result;
}

// Moving one type changes only the pairs it crosses. Accept strict improvements only.
function improve(seed, out) {
  const order = [...seed];
  let moves = 0;
  for (let pass = 0; pass < 16; pass++) {
    const previous = moves;
    for (const n of seed) {
      const i = order.indexOf(n);
      let best = i;
      let gain = 0;
      for (const direction of [-1, 1]) {
        let delta = 0;
        for (let j = i + direction; j >= 0 && j < order.length; j += direction) {
          const other = order[j];
          delta += direction * (Number(out.get(n).has(other)) - Number(out.get(other).has(n)));
          if (delta > gain) {
            best = j;
            gain = delta;
          }
        }
      }
      if (best !== i) {
        order.splice(i, 1);
        order.splice(best, 0, n);
        moves++;
      }
    }
    if (previous === moves) return { order, moves, converged: true };
  }
  return { order, moves, converged: false };
}

// Each reciprocal pair costs exactly one in every linear order. Removing both
// directions preserves the optimum up to that constant and may split the SCC.
function reduceGroup(nodes, out) {
  const residual = new Map(nodes.map(n => [n, new Map()]));
  const reverse = new Map(nodes.map(n => [n, new Set()]));
  let reciprocal = 0;
  for (const from of nodes) {
    for (const [to, edge] of out.get(from)) {
      if (!residual.has(to)) continue;
      if (out.get(to).has(from)) {
        if (from < to) reciprocal++;
      } else {
        residual.get(from).set(to, edge);
        reverse.get(to).add(from);
      }
    }
  }
  let lowerBound = reciprocal;
  const blocks = [];
  const order = [];
  for (const part of components(nodes, residual, reverse)) {
    if (part.length === 1) {
      order.push(part[0]);
      continue;
    }
    if (part.length > 16) {
      // Any remaining strong component contains at least one directed cycle.
      lowerBound++;
      blocks.push({ size: part.length, bound: 1, exact: false });
      continue;
    }
    const local = exact(part, residual);
    const index = new Map(local.map((n, i) => [n, i]));
    let bound = 0;
    for (const from of local) {
      for (const to of residual.get(from).keys()) {
        if (index.has(to) && index.get(from) < index.get(to)) bound++;
      }
    }
    lowerBound += bound;
    blocks.push({ size: part.length, bound, exact: true });
    order.push(...local);
  }
  return { reciprocal, blocks, lowerBound, solution: order.length === nodes.length ? order : null };
}

// All forward edges lie inside an SCC. Share one BFS among clients of each supplier.
function explainCycles(groups, pending, out) {
  const membership = new Map();
  for (const group of groups) for (const type of group.order) membership.set(type, group);
  const suppliers = new Map();
  for (const edge of pending) {
    if (!suppliers.has(edge.to)) suppliers.set(edge.to, []);
    suppliers.get(edge.to).push(edge);
  }
  const paths = new Map();
  for (const [start, clients] of suppliers) {
    const queue = [start];
    const parent = new Map([[start, null]]);
    for (const type of queue) {
      for (const edge of out.get(type).values()) {
        if (membership.get(edge.to) !== membership.get(start) || parent.has(edge.to)) continue;
        parent.set(edge.to, edge);
        queue.push(edge.to);
      }
    }
    for (const edge of clients) {
      const path = [];
      for (let node = edge.from; node !== start;) {
        const step = parent.get(node);
        if (!step) throw Error('Missing return path for ' + edge.from + ' -> ' + start);
        path.push(step);
        node = step.from;
      }
      paths.set(edge, path.reverse());
    }
  }
  return pending.map(edge => ({ ...edge, returnPath: paths.get(edge) }));
}

export function integrationOrder({ sha, types, edges, diagnostics = [] }) {
  const nodes = [...new Set(types)].sort();
  const out = new Map(nodes.map(n => [n, new Map()]));
  const incoming = new Map(nodes.map(n => [n, new Set()]));
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  for (const edge of [...edges].sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to)
      || compare(a.path, b.path) || a.line - b.line || compare(a.kind, b.kind))) {
    const { from, to } = edge;
    if (!out.has(from) || !out.has(to)) throw Error('Unknown graph endpoint');
    if (from === to || out.get(from).has(to)) continue;
    out.get(from).set(to, edge);
    incoming.get(to).add(from);
  }
  function forward(order) {
    const done = new Set();
    const pending = [];
    for (const n of order) {
      done.add(n);
      for (const edge of out.get(n).values()) if (!done.has(edge.to)) pending.push(edge);
    }
    return pending;
  }
  const groups = components(nodes, out, incoming).map(group => {
    if (group.length === 1) return { algorithm: 'SINGLE', order: group };
    if (group.length <= 12) return { algorithm: 'EXACT', order: exact(group, out) };
    const members = new Set(group);
    const cost = order => forward(order).filter(e => members.has(e.to)).length;
    const candidates = [['GREEDY', greedy(group, out, incoming)], ['LEXICAL', group]]
      .map(([algorithm, seed]) => {
        const improved = improve(seed, out);
        return { ...improved, seed: algorithm, initial: cost(seed), final: cost(improved.order) };
      });
    const best = candidates[0].final <= candidates[1].final ? candidates[0] : candidates[1];
    const { solution, ...bound } = reduceGroup(group, out);
    if (bound.lowerBound > best.final || (solution && cost(solution) !== bound.lowerBound)) {
      throw Error('Invalid integration bound');
    }
    const refined = solution && bound.lowerBound < best.final;
    return { ...best, ...bound, insertionCost: best.final,
      algorithm: refined ? 'REDUCED_EXACT' : best.moves ? 'INSERTION' : best.seed,
      order: refined ? solution : best.order, final: refined ? bound.lowerBound : best.final,
      previousCost: Math.min(...candidates.map(c => c.initial)) };
  });
  const order = groups.flatMap(g => g.order);
  const pending = forward(order);
  const links = nodes.flatMap(n => [...out.get(n).values()]);
  const previousCost = groups.reduce((sum, g) => sum + (g.previousCost == null ? 0 : g.previousCost - g.final), pending.length);
  const gap = groups.reduce((sum, g) => sum + (g.seed ? g.final - g.lowerBound : 0), 0);
  const insertionCost = groups.reduce((sum, g) => sum + (g.seed ? g.insertionCost - g.final : 0), pending.length);
  return { lowerBound: pending.length - gap, gap, insertionCost, sha, classes: nodes.length, dependencies: links.length, links, previousCost,
    cycles: groups.filter(g => g.order.length > 1).length, lexicalCost: forward(nodes).length,
    cost: pending.length, groups, pending: explainCycles(groups, pending, out), diagnostics };
}

export function analyzeOrder(repo, revision, module = "") {
  const graph = JSON.parse(run(java, ['-jar', join(root, 'target/version-regression.jar'), '--graph', resolve(repo), revision, ...(module ? [module] : [])],
    { timeout: 300000, maxBuffer: 128 * 1024 * 1024 }));
  if (!graph.types.length) throw Error('未找到可分析的 Java 类型，请核对提交和模块路径 src/main/java');
  return { ...integrationOrder(graph), ...(module ? { module } : {}) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , repo, revision, file, module] = process.argv;
  if (!repo || !revision || !file) throw Error('请提供仓库路径、提交和输出文件');
  const result = analyzeOrder(repo, revision, module);
  writeFileSync(file, JSON.stringify(result, null, 2), { flag: 'wx' });
  const { groups, pending, links, diagnostics, ...summary } = result;
  console.log({ ...summary, diagnostics: diagnostics.length });
}
