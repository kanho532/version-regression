import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { git, java, javac, root, run, writeJson } from './runtime.mjs';
import { evaluate } from './experiment.mjs';

const repo = resolve(process.argv[2] ?? join(root, '.local/commons-lang'));
const samples = [
  ['LANG-1848', 'a5e539db7869b7e985eed6e0cdd09883d11569f5', 'primitive'],
  ['LANG-1844', '618ab31f8e0d306d69ac75459866b213b6efb4fb', 'skip'],
  ['LANG-1849', '3d8a53a41ab739fdac6cab1e82167062f9cb2b77', 'index']
];
const cases = [
  ['index', '空元素索引', 'Validate'], ['skip', '超大跳读长度', 'text.StrBuilder'],
  ['primitive', '含空白的基本类型', 'ClassUtils'], ['plain', '标准基本类型', 'ClassUtils'],
  ['trim', '首尾空白', 'StringUtils'], ['number', '十进制解析', 'math.NumberUtils']
].map(([id, title, type]) => ({ id, title, revision: 1, types: ['org.apache.commons.lang3.' + type] }));
const ids = cases.map(c => c.id);
const parent = join(root, '.local/experiments');
mkdirSync(parent, { recursive: true });
const dir = mkdtempSync(join(parent, 'lang-'));
console.log(dir);
const catalog = join(dir, 'catalog.json');
writeJson(catalog, { cases });
const checks = join(root, 'fixtures/commons-lang/LangChecks.java');
writeFileSync(join(dir, 'LangChecks.java'), readFileSync(checks));

function execute(sha) {
  const cwd = join(dir, sha);
  mkdirSync(cwd);
  git(repo, 'archive', '--format=tar', '--output=' + join(cwd, 'source.tar'), sha, 'src/main/java');
  run('tar', ['-xf', 'source.tar'], { cwd });
  const sources = git(repo, 'ls-tree', '-r', '--name-only', sha, 'src/main/java').trim().split(/\r?\n/).filter(p => p.endsWith('.java'));
  writeFileSync(join(cwd, 'sources.txt'), sources.map(p => '"' + p + '"').join('\n'));
  run(javac, ['-J-Duser.language=en', '-proc:none', '-encoding', 'UTF-8', '-d', 'classes', '@sources.txt', '../LangChecks.java'], { cwd });
  const output = run(java, ['-Duser.language=en', '-Duser.country=US', '-cp', 'classes', 'LangChecks'], { cwd });
  writeFileSync(join(cwd, 'observations.tsv'), output);
  const rows = output.trim().split(/\r?\n/).map(line => line.split('\t'));
  if (rows.length !== ids.length || rows.some((r, i) => r.length !== 3 || r[0] !== ids[i])) throw Error('Incomplete checks');
  return rows;
}

const results = [];
for (const [issue, target, expectedFix] of samples) {
  const base = git(repo, 'rev-parse', target + '^').trim();
  const before = execute(base);
  const after = execute(target);
  const observations = before.map(([id, expected, value], i) => {
    if (expected !== after[i][1]) throw Error('Changed oracle');
    return { id, expected, before: value, after: after[i][2] };
  });
  const relevant = observations.filter(o => o.before !== o.expected && o.after === o.expected).map(o => o.id);
  console.log(issue, observations.filter(o => o.before !== o.after));
  if (relevant.length !== 1 || relevant[0] !== expectedFix || observations.some(o => o.before === o.expected && o.after !== o.expected)) {
    throw Error('Unexpected repair set for ' + issue);
  }
  const report = JSON.parse(run(java, ['-jar', join(root, 'target/version-regression.jar'), repo, base, target, catalog, '3'],
    { timeout: 300000, maxBuffer: 128 * 1024 * 1024 }));
  if (base !== report.baseSha || target !== report.targetSha) throw Error('Analysis commit mismatch');
  const rows = evaluate(report, ids, relevant);
  writeJson(join(dir, issue + '.json'), report);
  results.push({ base: issue + '^', target: issue, baseSha: base, targetSha: target,
    relevant, observations, rows, warnings: Object.values(report.diagnostics).flat().length });
  console.log(rows.map(r => [r.strategy, r.selected.length, r.hits]));
}
writeJson(join(dir, 'execution.json'), results);
