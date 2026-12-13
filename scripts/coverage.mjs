import { SaxesParser } from 'saxes';

function count(value) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw Error('Invalid JaCoCo counter');
  return Number(value);
}

export function changedCoverage(analysis, bytes) {
  const sourceRoot = (analysis.module ? analysis.module + '/' : '') + 'src/main/java/';
  const files = new Map();
  const parser = new SaxesParser();
  const stack = [];
  let pkg;
  let source;
  parser.on('doctype', value => {
    if (!/^\s*report\s+PUBLIC\s+"-\/\/JACOCO\/\/DTD Report 1\.1\/\/EN"\s+"report\.dtd"\s*$/.test(value)) {
      throw Error('Unsupported JaCoCo DOCTYPE');
    }
  });
  parser.on('opentag', ({ name, attributes: a }) => {
    const parent = stack.at(-1);
    if (!parent && name !== 'report') throw Error('Expected JaCoCo report');
    if (name === 'package') {
      if (!['report', 'group'].includes(parent) || typeof a.name !== 'string') throw Error('Invalid JaCoCo package');
      pkg = a.name;
    } else if (name === 'sourcefile') {
      if (parent !== 'package' || !a.name) throw Error('Invalid JaCoCo source');
      const path = sourceRoot + (pkg ? pkg + '/' : '') + a.name;
      if (files.has(path)) throw Error('Ambiguous JaCoCo source: ' + path);
      source = new Map();
      files.set(path, source);
    } else if (name === 'line') {
      if (parent !== 'sourcefile') throw Error('Invalid JaCoCo line');
      const line = count(a.nr);
      const missed = count(a.mi);
      const covered = count(a.ci);
      if (!line || source.has(line)) throw Error('Invalid or duplicate JaCoCo line');
      source.set(line, { line, missed, covered });
    }
    stack.push(name);
  });
  parser.on('closetag', () => stack.pop());
  parser.write(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).close();
  if (!files.size) throw Error('JaCoCo report has no source files');
  const changes = [];
  let total = 0;
  let hit = 0;
  let partial = 0;
  for (const { newPath, edits } of analysis.files) {
    if (!newPath?.startsWith(sourceRoot) || !newPath.endsWith('.java')) continue;
    const ranges = edits.filter(e => e.newEndExclusive > e.newStart);
    if (!ranges.length) continue;
    const lines = [];
    const entries = files.get(newPath);
    for (const entry of entries?.values() ?? []) {
      if (!(entry.missed + entry.covered) ||
          !ranges.some(e => e.newStart <= entry.line && entry.line < e.newEndExclusive)) continue;
      total++;
      if (entry.covered) hit++;
      if (entry.covered && entry.missed) partial++;
      lines.push(entry);
    }
    changes.push({ path: newPath, reported: Boolean(entries), lines });
  }
  return { total, hit, partial, missed: total - hit, ratio: total ? hit / total : null,
    missingFiles: changes.filter(f => !f.reported).length, changes };
}
