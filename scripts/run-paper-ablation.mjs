import { join } from 'node:path';
import { mkdirSync, readdirSync, readFileSync, copyFileSync, existsSync } from 'node:fs';
import { readTrace } from './plan-trace.mjs';
import { root, git, run, writeJson } from './runtime.mjs';
import { generateFile, sourceIndex, checkFile, maxBytes, maxRequests } from './java-agent.mjs';
import { requestPlan } from './contract-planner.mjs';
import { deepseekConfig } from './deepseek-plan.mjs';
import { readProposal, fingerprint } from './plan-format.mjs';
import { nativeRun } from './agent-maven.mjs';
import { analyzeVersions } from './analysis-service.mjs';
import { PlanStore } from './plans.mjs';
import { z } from 'zod';
import assert from 'node:assert/strict';

const [, , phase] = process.argv;
const study = join(root, '.local/paper-ablation');
const fixtures = join(root, 'fixtures/java-agent');
const framework = 'JUnit Jupiter 5.11.4, JDK 17, no third-party testing libraries. One short reproduction test preferred.';

const cases = [
  {
    set: 'Csv', id: 15, report: 'CSV-219',
    repoSrc: join(root, '.local/junit-agent-study/Csv'),
    base: 'e76c4d809cf2b39a9d7fe831b63e60891fe47f55',
    fixed: '8b3de71fd99d0fa07cb6a3a35b583bbb170aab66',
    issue: 'CSVFormat.EXCEL quotes the first field when a record contains ordinary Japanese, Chinese or Korean letters. Excel writes the three Japanese fields あ, い and う as a comma-separated record without those extra quotes.',
    reuseFullTrace: join(fixtures, 'Csv-15/candidate.json')
  },
  {
    set: 'Csv', id: 16, report: 'CSV-224',
    repoSrc: join(root, '.local/junit-agent-study/Csv'),
    base: '33f662b219b439af5134de4553a1bb9485136999',
    fixed: 'f368f64fa7f9acdcc01084f676e8b9c2b86f946e',
    issue: 'CSVParser can lose a row if callers obtain a fresh iterator after peeking with hasNext(). Peeking must not consume a record that the next iterator should return.',
    reuseFullTrace: join(fixtures, 'Csv-16/candidate.json')
  },
  {
    set: 'Cli', id: 39, report: 'CLI-274',
    repoSrc: join(root, '.local/junit-agent-study/Cli'),
    base: '70a392756c713f404fed0e3ddd48aa18ce20485f',
    fixed: '0b453953fa5f55cf2e8fd034d4d55972deb7647a',
    issue: 'When a command line option requests a FileInputStream, getParsedOptionValue returns a File and never checks whether the file exists. The caller expects the requested stream type for an existing file. Use a disposable temporary file if necessary.',
    reuseFullReply: join(fixtures, 'Cli-39/model-traces/8ee5dad9e98210b316acf72027e4b9b789965b34dfb1f5366da6c48e7cc34434.json'),
    reuseFullDir: join(fixtures, 'Cli-39/model-traces')
  },
  {
    set: 'Cli', id: 40, report: 'CLI-282',
    repoSrc: join(root, '.local/junit-agent-study/Cli'),
    base: 'e400f9256a2af526e9a06b9d5d2965965109a8db',
    fixed: 'b0024d482050a08efc36c3cabee37c0af0e57a10',
    issue: 'When createValue on TypeHandler receives a class that it cannot convert to, it silently returns null. The documented conversion failure should yield ParseException.',
    reuseFullTrace: join(fixtures, 'Cli-40/candidate.json')
  },
  {
    set: 'Codec', id: 13, report: 'CODEC-184',
    repoSrc: join(root, '.local/d4j-codec-blind/Codec'),
    base: '8c145775da55fb33104751199a28809acb657c1f',
    fixed: '37ba197e62d6b60037d18afc33801e6221f1b8c6',
    issue: 'DoubleMetaphone.isDoubleMetaphoneEqual throws NullPointerException when called with empty strings such as isDoubleMetaphoneEqual("", "", false). Empty strings should be handled without throwing NPE.'
  },
  {
    set: 'Codec', id: 14, report: 'CODEC-187',
    repoSrc: join(root, '.local/d4j-codec-blind/Codec'),
    base: '50a1d17b5402accbdd59e62e68fa96172c9e3764',
    fixed: '39d5df29fb768fd257f9d328b99f00bc69ec864a',
    issue: 'BeiderMorseEncoder phonetic matching produces inconsistent or wrong phonetic tokens for names because of outdated/incorrect BMPM Phoneme comparison or sorting rules.'
  },
  {
    set: 'Codec', id: 15, report: 'CODEC-199',
    repoSrc: join(root, '.local/d4j-codec-blind/Codec'),
    base: '8fc193527df27beeeb638e6e812e8c4df6c72f46',
    fixed: '28b7b958d39730fc278fd1919bf335c52133a1a2',
    issue: 'Bug in HW rule in Soundex.getMappingCode(): the Soundex algorithm says that if two characters mapping to the same code are separated by H or W, the second is not encoded. However, the implementation skips encoding a character preceded by two H/W characters regardless of what the last consonant was.'
  },
  {
    set: 'Codec', id: 16, report: 'CODEC-200',
    repoSrc: join(root, '.local/d4j-codec-blind/Codec'),
    base: '38357dffa2dd39c91c4523beade08c12e8009acb',
    fixed: 'c82fe35c48bd0082c16644d16d82d1be79d6b9d1',
    issue: "Base32.HEX_DECODE_TABLE contains the wrong value 32, which disallows using 'W' as padding or causes 'W' to be treated as a valid base32 hex alphabet character.",
    reuseFullTrace: join(root, '.local/d4j-codec-blind/Codec-16/candidate.json')
  },
  {
    set: 'Codec', id: 17, report: 'CODEC-229',
    repoSrc: join(root, '.local/d4j-codec-blind/Codec'),
    base: '1a4d9cc2572d220664f1b7c377cd318cd253052e',
    fixed: 'd2f27093d7d95a07da901902f894d88b4ecc3e95',
    issue: 'StringUtils.newStringXxx(null) methods such as StringUtils.newStringIso8859_1(null) should return null instead of throwing NullPointerException.',
    reuseFullTrace: join(root, '.local/d4j-codec-blind/Codec-17/candidate.json')
  },
  {
    set: 'Codec', id: 18, report: 'CODEC-231',
    repoSrc: join(root, '.local/d4j-codec-blind/Codec'),
    base: 'ca30fae3acb59a5caef3c3c21eecae7c928827e0',
    fixed: '5ef5bd199a4e3df74479b4b363fa29b0b3092547',
    issue: 'StringUtils.equals(CharSequence cs1, CharSequence cs2) can fail with StringIndexOutOfBoundsException when the two sequences have different lengths.',
    reuseFullTrace: join(root, '.local/d4j-codec-blind/Codec-18/candidate.json')
  }
];

const key = c => c.set + '-' + c.id;
const dir = c => join(study, key(c));
const repo = c => join(dir(c), 'snapshot');

function loadEnv() {
  const envFile = join(root, '..', '.env');
  if (existsSync(envFile)) {
    for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?)\s*$/.exec(line);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}

function materialize(c, revision) {
  const local = repo(c);
  const paths = ['src/main/java/', 'src/main/resources/'];
  const ids = {};
  for (const prefix of paths) {
    let raw = '';
    try {
      raw = git(c.repoSrc, 'ls-tree', '-r', '-z', revision, '--', prefix);
    } catch {
      continue;
    }
    for (const entry of raw.split('\0').filter(Boolean)) {
      const m = /^100(?:644|755) blob ([0-9a-f]{40})\t(.+)$/.exec(entry);
      if (!m) continue;
      const [, id, p] = m;
      if (p.includes('..') || /[\x00-\x1f\\:]/.test(p)) continue;
      ids[p] = id;
      const blob = run('git', ['-C', c.repoSrc, 'cat-file', 'blob', id], { encoding: null });
      assert.equal(run('git', ['-C', local, 'hash-object', '-w', '--stdin'], { input: blob }).trim(), id);
    }
  }
  assert.ok(Object.keys(ids).length, 'No files materialized for ' + key(c));
  git(local, 'read-tree', '--empty');
  git(local, '-c', 'core.autocrlf=false', 'add', 'pom.xml');
  run('git', ['-C', local, 'update-index', '--index-info'], {
    input: Object.entries(ids).map(([p, id]) => '100644 ' + id + '\t' + p + '\n').join('')
  });
  git(local, '-c', 'user.name=Study', '-c', 'user.email=study@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Snapshot ' + revision.slice(0, 8));
  return { sha: git(local, 'rev-parse', 'HEAD').trim() };
}

// Baseline 1: One-shot generation (no graph, no on-demand source queries)
async function generateOneShot(c, baseSha) {
  const index = sourceIndex(repo(c), baseSha);
  const payload = { issue: c.issue, framework, classes: index.names.slice(0, 64) };
  const profile = { source: 'ABLATION_ONESHOT', base: baseSha, id: key(c) };
  const guidance = [
    'You are a Java regression test developer. Return one JSON object, no markdown.',
    'Format: {"reason":"short rationale in Chinese","code":"complete Java source file"}.',
    'Use one class named AgentRegressionTest with package matching the production class. Include imports and normal @Test methods with explicit assertions. No disabled/parameterized tests.'
  ].join('\n');
  const schema = z.object({ reason: z.string().min(1).max(1200), code: z.string().min(1).max(16000) }).strict();
  const env = deepseekConfig({ approved: true });
  const answer = await requestPlan(profile, {
    guidance,
    payload,
    recognize: (_, raw) => {
      const plan = schema.parse(readProposal(raw).draft);
      checkFile(plan.code);
      return { plan, format: 'agent-file' };
    }
  }, { env, allowRemote: true, repair: false });
  const meta = checkFile(answer.plan.code);
  return {
    ...meta,
    code: answer.plan.code,
    reason: answer.plan.reason,
    steps: [{ traceId: answer.traceId, usage: answer.usage }],
    tokens: answer.usage?.total_tokens ?? 0,
    requests: 1
  };
}

// Ablation 2: No-Graph (find + source only, graph tool disabled)
async function generateNoGraph(c, baseSha) {
  const index = sourceIndex(repo(c), baseSha);
  const context = { issue: c.issue, framework, sides: ['base'], classes: index.names.slice(0, 64) };
  const profile = { source: 'ABLATION_NOGRAPH', base: baseSha, id: key(c) };
  const querySchema = z.object({
    side: z.enum(['base']).default('base'),
    tool: z.enum(['find', 'source']),
    type: z.string().max(240),
    method: z.string().max(300).optional(),
    line: z.number().int().positive().optional()
  }).strict();
  const respSchema = z.union([
    z.object({ queries: z.array(querySchema).min(1).max(4) }).strict(),
    z.object({ reason: z.string().min(1).max(1200), code: z.string().min(1).max(16000) }).strict()
  ]);
  const guidance = [
    'You are a Java regression test developer. Return one JSON object, no markdown.',
    'To inspect production code, return {"queries":[{"tool":"find","type":"PartialName"},{"tool":"source","type":"ClassName","method":"optionalMethodName"}]}. Up to four queries. Only "find" and "source" tools are available (no dependency graph tool). "source" also accepts line (1-based). Query production source before writing.',
    'Then return {"reason":"short rationale in Chinese","code":"complete Java source file"}. Use one class named AgentRegressionTest, package matching production. Include imports and normal @Test methods with explicit assertions. No disabled/parameterized tests. Write the file on the last request.'
  ].join('\n');
  const env = deepseekConfig({ approved: true });
  const steps = [], history = [];
  let seenSource = false, used = 0;
  const bytes = v => Buffer.byteLength(JSON.stringify(v));
  for (let i = 0; i < maxRequests; i++) {
    const last = i === maxRequests - 1;
    const payload = { ...context, observations: [...history], requestsLeft: maxRequests - i, writeNow: last };
    while (bytes(payload) > maxBytes && payload.observations.length > 1) payload.observations.shift();
    let answer;
    try {
      answer = await requestPlan(profile, {
        guidance,
        payload,
        recognize: (_, raw) => {
          const plan = respSchema.parse(readProposal(raw).draft);
          if (plan.code) {
            if (!seenSource) throw Error('Query production source first.');
            checkFile(plan.code);
          } else if (last) throw Error('查询预算耗尽，未生成测试');
          return { plan, format: 'agent-file' };
        }
      }, { env, allowRemote: true, repair: false });
    } catch (e) {
      if (last || !e.traceId || !e.attempts?.[0]?.replyHash) throw e;
      const error = e.attempts[0].issues.join(' ').slice(0, 300);
      steps.push({ error, traceId: e.traceId, usage: e.attempts[0].usage });
      history.push({ error });
      continue;
    }
    steps.push({ traceId: answer.traceId, usage: answer.usage, queries: answer.plan.queries });
    if (answer.plan.code) {
      const meta = checkFile(answer.plan.code);
      return {
        ...meta,
        code: answer.plan.code,
        reason: answer.plan.reason,
        steps,
        tokens: steps.reduce((n, s) => n + (s.usage?.total_tokens ?? 0), 0),
        requests: steps.length
      };
    }
    for (const q of answer.plan.queries) {
      const data = index.read(q);
      const item = { query: q, data };
      const n = bytes(item);
      if (n > 6000 || used + n > 48000) {
        history.push({ error: 'Response too large. Narrow scope or write now.' });
        continue;
      }
      used += n;
      if (data.source) seenSource = true;
      history.push(item);
    }
  }
  throw Error('未生成测试');
}

function traceIds(folder) {
  const traces = join(folder, 'model-traces');
  return existsSync(traces) ? readdirSync(traces).filter(f => /^[a-f0-9]{64}\.json$/.test(f))
    .map(f => f.slice(0, -5)) : [];
}

// Failed requests count too. Older failed candidates only saved the error,
// so recover their attempts from the dedicated case/mode archive.
function usageFor(c, mode, cand) {
  const reused = !!cand.file?.reused;
  let folder = join(dir(c), 'archive-' + mode);
  if (reused) folder = c.set === 'Codec' ? join(root, '.local/d4j-codec-blind', key(c), 'archive')
    : join(fixtures, key(c));
  const steps = cand.file?.steps;
  const ids = steps?.length ? steps.map(s => s.traceId) : cand.traceIds ?? traceIds(folder);
  assert.equal(new Set(ids).size, ids.length, '重复的模型记录');
  if (cand.file || cand.generationError?.includes('本机模型记录')) assert.ok(ids.length, '缺少模型记录 ' + key(c));
  const attempts = ids.flatMap(id => readTrace(id, folder).attempts);
  const unknownTokens = attempts.filter(a => !Number.isSafeInteger(a.usage?.total_tokens)).length;
  const tokens = attempts.reduce((sum, a) => sum + (a.usage?.total_tokens ?? 0), 0);
  return { requests: attempts.length, tokens, unknownTokens, reused };
}

function loadReusedFull(c) {
  if (c.reuseFullTrace) {
    const cand = JSON.parse(readFileSync(c.reuseFullTrace, 'utf8'));
    const f = cand.file;
    const tokens = f.steps.reduce((n, s) => n + (s.usage?.total_tokens ?? 0), 0);
    return { ...checkFile(f.code), code: f.code, reason: f.reason, steps: f.steps, tokens, requests: f.steps.length, reused: true };
  }
  if (c.reuseFullReply) {
    const trace = JSON.parse(readFileSync(c.reuseFullReply, 'utf8'));
    const { draft } = readProposal(trace.replies.at(-1));
    const folder = join(c.reuseFullDir, '..');
    const steps = traceIds(folder).map(traceId => ({ traceId, ...readTrace(traceId, folder) }))
      .sort((a, b) => a.time.localeCompare(b.time)).map(({ traceId, usage }) => ({ traceId, usage }));
    const tokens = steps.reduce((n, s) => n + (s.usage?.total_tokens ?? 0), 0);
    return { ...checkFile(draft.code), code: draft.code, reason: draft.reason, steps, tokens, requests: steps.length, reused: true };
  }
  return null;
}

if (phase === 'prepare') {
  mkdirSync(study, { recursive: true });
  for (const c of cases) {
    if (!existsSync(dir(c))) {
      mkdirSync(dir(c), { recursive: true });
      git(dir(c), 'init', '-q', 'snapshot');
      copyFileSync(join(fixtures, 'pom.xml'), join(repo(c), 'pom.xml'));
      const base = materialize(c, c.base);
      writeJson(join(dir(c), 'base.json'), base);
      console.log('Prepared', key(c), base.sha);
    } else {
      console.log('Exists', key(c));
    }
  }
} else if (phase === 'generate') {
  loadEnv();
  const modeFilter = process.argv[3]; // optional: oneshot | nograph | full
  const modes = modeFilter ? [modeFilter] : ['full', 'nograph', 'oneshot'];
  for (const mode of modes) {
    for (const c of cases) {
      const outFile = join(dir(c), `cand-${mode}.json`);
      if (existsSync(outFile)) {
        console.log('SKIP', mode, key(c));
        continue;
      }
      process.env.VR_GENERATED_ARCHIVE = join(dir(c), 'archive-' + mode);
      const earlier = new Set(traceIds(process.env.VR_GENERATED_ARCHIVE));
      const base = JSON.parse(readFileSync(join(dir(c), 'base.json'), 'utf8'));
      const out = { id: key(c), report: c.report, mode, base };
      try {
        if (mode === 'full') {
          const reused = loadReusedFull(c);
          if (reused) {
            out.file = reused;
          } else {
            const f = await generateFile({ repo: repo(c), base: base.sha, issue: c.issue, framework });
            out.file = { ...f, tokens: f.steps.reduce((n, s) => n + (s.usage?.total_tokens ?? 0), 0), requests: f.steps.length };
          }
        } else if (mode === 'nograph') {
          out.file = await generateNoGraph(c, base.sha);
        } else if (mode === 'oneshot') {
          out.file = await generateOneShot(c, base.sha);
        }
        console.log('OK', mode, key(c), 'req=' + out.file.requests, 'tok=' + out.file.tokens, 'tests=' + out.file.names.length);
      } catch (e) {
        out.generationError = e.message;
        out.traceIds = traceIds(process.env.VR_GENERATED_ARCHIVE).filter(id => !earlier.has(id));
        console.log('ERR', mode, key(c), e.message.slice(0, 140));
      }
      writeJson(outFile, out);
    }
  }
} else if (phase === 'score') {
  const table = [];
  for (const c of cases) {
    const modes = ['oneshot', 'nograph', 'full'];
    const local = repo(c);
    const base = JSON.parse(readFileSync(join(dir(c), 'base.json'), 'utf8')).sha;
    const entries = modes.map(mode => {
      const cand = JSON.parse(readFileSync(join(dir(c), 'cand-' + mode + '.json'), 'utf8'));
      assert.ok(cand.id === key(c) && cand.mode === mode && cand.base.sha === base, '候选与题目或版本不符');
      return { mode, cand, scoreFile: join(dir(c), 'score-' + mode + '.json'), usage: usageFor(c, mode, cand) };
    });
    let analysis;
    if (entries.some(e => e.cand.file && !existsSync(e.scoreFile))) {
      if (git(local, 'rev-parse', 'HEAD').trim() === base) {
        writeJson(join(dir(c), 'fixed.json'), materialize(c, c.fixed));
      }
      const fixed = JSON.parse(readFileSync(join(dir(c), 'fixed.json'), 'utf8')).sha;
      process.env.REGRESSION_PROJECTS = join(dir(c), 'projects.json');
      writeJson(process.env.REGRESSION_PROJECTS, [{ id: key(c), repo: local, catalog: 'fixtures/empty-catalog.json' }]);
      const { analysisId } = await analyzeVersions({ projectId: key(c), base, target: fixed });
      analysis = new PlanStore(join(root, '.local/analyses')).read(analysisId).analysis;
    }
    for (const {mode, cand, scoreFile, usage} of entries) {
      let row;
      if (existsSync(scoreFile)) {
        row = JSON.parse(readFileSync(scoreFile, 'utf8'));
        assert.ok(row.id === key(c) && row.mode === mode && row.valid === !!cand.file, '评分与候选不符');
      } else if (!cand.file) {
        row = { id: key(c), report: c.report, mode, valid: false, compiled: false, stable: false, resolved: false, reason: cand.generationError };
      } else {
        const res = nativeRun(local, analysis, cand.file);
        const compiled = !res.base.error && !res.target.error;
        const stable = !!(res.base.stable && res.target.stable);
        const resolved = !!(compiled && stable && res.outcomes.some(o => o.status === 'RECOVERED') && res.outcomes.every(o => o.after === 'PASS'));
        row = {
          id: key(c), report: c.report, mode,
          valid: true, compiled, stable, resolved,
          outcomes: res.outcomes.map(o => o.status),
          coverage: { hit: res.coverage.hit, total: res.coverage.total, covered: res.coverage.covered, branches: res.coverage.branches },
          baseErr: res.base.kind || undefined,
          targetErr: res.target.kind || undefined
        };
      }
      Object.assign(row, usage);
      if (!existsSync(scoreFile) || readFileSync(scoreFile, 'utf8') !== JSON.stringify(row, null, 2) + '\n') {
        writeJson(scoreFile, row);
      }
      table.push(row);
      console.log('SCORED', mode.padEnd(7), key(c).padEnd(8), 'valid=' + row.valid, 'comp=' + row.compiled, 'F2P=' + row.resolved, 'req=' + row.requests, 'tok=' + row.tokens);
    }
  }
  writeJson(join(study, 'summary.json'), table);
  console.log('\n=== AGGREGATE ===');
  for (const mode of ['oneshot', 'nograph', 'full']) {
    const rows = table.filter(r => r.mode === mode);
    const valid = rows.filter(r => r.valid).length;
    const compiled = rows.filter(r => r.compiled).length;
    const resolved = rows.filter(r => r.resolved).length;
    const totalReq = rows.reduce((n, r) => n + (r.requests || 0), 0);
    const totalTok = rows.reduce((n, r) => n + (r.tokens || 0), 0);
    const missing = rows.reduce((n, r) => n + r.unknownTokens, 0);
    console.log(mode, 'valid', valid, 'compiled', compiled, 'F2P', resolved, 'requests', totalReq,
      'known tokens', totalTok, 'missing usage', missing, 'reused', rows.filter(r => r.reused).length);
  }
} else {
  throw Error('Usage: prepare | generate [mode] | score');
}
