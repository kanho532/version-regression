// Both consumers use the same denominator. Detail filters never change the cohort.
export function replayView(methods, { cohort = 'all', strategy = 'dual3', filter = 'failed' } = {}) {
  const pool = methods.filter(m => cohort === 'all' || m.added === (cohort === 'added'));
  const fixes = pool.filter(m => m.failed).length;
  const chosen = (m, key) => key === 'full' || (key === 'file' ? m.file : m.selected);
  const metrics = ['full', 'file', 'dual3'].map(key => {
    const selected = pool.filter(m => chosen(m, key));
    const hits = selected.filter(m => m.failed).length;
    return {
      strategy: key, selected: selected.length, hits, missed: fixes - hits,
      recall: fixes ? hits / fixes : null,
      precision: selected.length ? hits / selected.length : null,
      reduction: pool.length ? (pool.length - selected.length) / pool.length : null
    };
  });
  const rows = pool.map(m => ({ method: m.method, added: m.added, failed: m.failed,
    selected: chosen(m, strategy) })).filter(m => filter === 'all' ||
      (filter === 'excluded' ? !m.selected : m[filter]));
  return { cohort, total: pool.length, fixes, metrics, strategy, filter, rows };
}
