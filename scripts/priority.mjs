// Rank only from the plan and line data. Verdicts are joined after all orders are fixed.
function rank(features, strategy) {
  const remaining = [...features];
  const gain = new Map();
  const byLine = new Map();
  if (strategy === 'TOTAL') remaining.sort((a, b) => b.lines.length - a.lines.length);
  if (strategy === 'ADDITIONAL') {
    for (const item of features) {
      gain.set(item, item.lines.length);
      for (const line of item.lines) {
        if (!byLine.has(line)) byLine.set(line, []);
        byLine.get(line).push(item);
      }
    }
  }
  const seen = new Set();
  const steps = [];
  while (remaining.length) {
    let best = 0;
    let score = -1;
    if (strategy === 'ADDITIONAL') {
      for (const [i, item] of remaining.entries()) {
        const value = gain.get(item);
        if (value > score) {
          best = i;
          score = value;
        }
      }
    }
    const [item] = remaining.splice(best, 1);
    const previous = seen.size;
    for (const line of item.lines) {
      if (seen.has(line)) continue;
      seen.add(line);
      for (const affected of byLine.get(line) ?? []) gain.set(affected, gain.get(affected) - 1);
    }
    steps.push({ caseId: item.caseId, hit: item.lines.length, added: seen.size - previous, cumulative: seen.size });
  }
  return { strategy, steps };
}

export function coverageOrders(cases) {
  const selected = cases.filter(c => c.selected);
  if (!selected.some(c => c.coverage)) return null;
  const features = [];
  let universe;
  for (const { caseId, coverage } of selected) {
    if (!coverage || coverage.missingFiles) return { unavailable: '存在未采集覆盖率的用例或缺少报告的变更文件' };
    const instructions = new Map();
    const lines = [];
    for (const file of coverage.changes) {
      for (const line of file.lines) {
        const key = JSON.stringify([file.path, line.line]);
        instructions.set(key, line.covered + line.missed);
        if (line.covered) lines.push(key);
      }
    }
    universe ??= instructions;
    if (instructions.size !== universe.size || [...instructions].some(([k, n]) => universe.get(k) !== n)) {
      return { unavailable: '各用例的变更行或指令总数不一致' };
    }
    features.push({ caseId, lines });
  }
  if (!universe.size) return { unavailable: '没有可计算的变更行' };
  const orders = ['PLAN', 'TOTAL', 'ADDITIONAL'].map(strategy => rank(features, strategy));
  return { totalLines: universe.size, orders };
}

export function replayCoverage(cases) {
  const ranked = coverageOrders(cases);
  if (!ranked?.orders) return ranked;
  const { totalLines, orders } = ranked;
  const selected = cases.filter(c => c.selected);
  const failed = new Set(selected.filter(c => c.status === 'FAIL').map(c => c.caseId));
  const valid = selected.every(c => ['PASS', 'FAIL'].includes(c.status));
  for (const order of orders) {
    const index = order.steps.findIndex(s => failed.has(s.caseId));
    order.firstFailure = valid && index >= 0 ? index + 1 : null;
    order.meanPrefixCoverage = order.steps.reduce((sum, step) => sum + step.cumulative, 0)
      / (order.steps.length * totalLines);
  }
  return { totalLines, validVerdicts: valid, orders };
}
