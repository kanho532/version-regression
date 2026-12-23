import { SaxesParser } from 'saxes';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { PlanStore } from './plans.mjs';
import { reconcile } from './history.mjs';
import { changedCoverage } from './coverage.mjs';
import { root, writeJson } from './runtime.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');

export function parseReport(xml) {
  const parser = new SaxesParser();
  const stack = [];
  const records = [];
  let current;
  const outcomes = new Map([['failure', 'FAIL'], ['error', 'ERROR'], ['skipped', 'SKIPPED']]);
  parser.on('doctype', () => { throw new Error('DOCTYPE is unsupported'); });
  parser.on('opentag', ({ name, attributes }) => {
    const parent = stack.at(-1);
    if (!parent && !['testsuite', 'testsuites'].includes(name)) throw new Error('Invalid suite root');
    if (name === 'testcase') {
      if (parent !== 'testsuite' || current || !attributes.classname || !attributes.name) {
        throw new Error('Expected a named testcase directly inside testsuite');
      }
      current = { test: attributes.classname + '#' + attributes.name, status: 'PASS' };
    } else if (outcomes.has(name)) {
      if (parent !== 'testcase' || current.status !== 'PASS') throw new Error('Ambiguous test outcome');
      current.status = outcomes.get(name);
      current.error = attributes.message || attributes.type || name;
    } else if (parent === 'testcase' && !['system-out', 'system-err', 'properties'].includes(name)) {
      throw new Error('Unsupported testcase element: ' + name);
    }
    stack.push(name);
  });
  parser.on('closetag', () => {
    if (stack.pop() === 'testcase') {
      records.push(current);
      current = undefined;
    }
  });
  // Strip XML 1.0 disallowed control chars (e.g. NUL or U+FFFE emitted in assertion messages) before parsing.
  const sanitized = xml.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '\uFFFD');
  parser.write(sanitized).close();
  return records;
}

export function importReports({ files, coverageFile, ...input }, options) {
  if (!Array.isArray(files) || !files.length) throw new Error('No XML reports provided');
  return importDocuments({ ...input, coverageBytes: coverageFile ? readFileSync(coverageFile) : undefined,
    documents: files.map(file => readFileSync(file)) }, options);
}

export function importIsolated(input, options) {
  return importIsolatedDocuments(input, path => readFileSync(path), options);
}

export function importIsolatedDocuments({ planId, sha, executionId, pairs, preview = false }, read, options) {
  if (!Array.isArray(pairs) || !pairs.length) throw Error('Expected isolated report pairs');
  const bindings = new Map();
  const store = options?.store ?? new PlanStore();
  const selected = store.execution(planId, sha);
  const isolated = new Map();
  const documents = [];
  for (const { caseId, revision, test, junit, jacoco } of pairs) {
    if (revision !== undefined && !selected.some(item => item.caseId === caseId && item.revision === revision)) {
      throw Error('用例或修订号与计划不符　' + caseId);
    }
    if (bindings.has(caseId) || isolated.has(test)) throw Error('Duplicate isolated binding');
    const xml = read(junit);
    const records = parseReport(new TextDecoder('utf-8', { fatal: true }).decode(xml));
    if (records.length !== 1 || records[0].test !== test || records[0].status === 'SKIPPED') {
      throw Error('Expected one executed test matching ' + test);
    }
    bindings.set(caseId, test);
    isolated.set(test, read(jacoco));
    documents.push(xml);
  }
  return importDocuments({ planId, sha, executionId, bindings: Object.fromEntries(bindings), isolated, documents, preview }, { ...options, store });
}

export function importDocuments({ planId, sha, executionId, bindings, documents: buffers, coverageBytes, isolated, preview = false },
    { store = new PlanStore(), localMaven = false, directory = join(root, '.local', 'runs') } = {}) {
  if (!/^[a-f0-9]{40}$/.test(sha) || typeof executionId !== 'string' || !executionId.trim()) {
    throw new Error('Expected complete SHA and a build execution ID');
  }
  const selected = store.execution(planId, sha);
  const plan = store.read(planId);
  const mapping = new Map();
  if (!bindings || typeof bindings !== 'object' || Array.isArray(bindings)) throw new Error('Invalid bindings');
  for (const [id, test] of Object.entries(bindings)) {
    const item = selected.find(entry => entry.caseId === id);
    if (item?.junit && item.junit !== test) throw Error('测试方法与用例目录不符 ' + id);
    if (plan.schedule && !plan.schedule.evidence.some(e => e.caseId === id && e.test === test)) {
      throw Error('Scheduled baseline method mismatch: ' + id);
    }
    if (!item || typeof test !== 'string' || !test.includes('#') || mapping.has(test)) {
      throw new Error('Invalid or ambiguous binding: ' + id);
    }
    mapping.set(test, item);
  }
  if (!Array.isArray(buffers) || !buffers.length) throw new Error('No XML reports provided');
  const documents = new Map();
  for (const bytes of buffers) {
    documents.set(hash(bytes), bytes);
  }
  const hashes = [...documents.keys()].sort();
  const results = [];
  for (const fingerprint of hashes) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(documents.get(fingerprint));
    for (const record of parseReport(text)) {
      const item = mapping.get(record.test);
      results.push({ ...record, fingerprint, caseId: item?.caseId ?? null, revision: item?.revision ?? null });
    }
  }
  const source = { executionId, hashes, bindings: Object.entries(bindings).sort(), versionSource: localMaven ? 'LOCAL_MAVEN' : 'USER_DECLARED' };
  if (isolated) {
    source.isolated = results.map(result => {
      const bytes = isolated.get(result.test);
      result.coverage = changedCoverage(plan.analysis, bytes);
      return { caseId: result.caseId, junitHash: result.fingerprint, coverageHash: hash(bytes) };
    });
  }
  const coverage = coverageBytes ? changedCoverage(plan.analysis, coverageBytes) : undefined;
  if (coverageBytes) source.coverageHash = hash(coverageBytes);
  const report = { planId, sha, dataset: 'surefire', source, results, coverage, finishedAt: new Date().toISOString() };
  const { status, counts, unmatched } = reconcile(plan, report);
  if (preview) {
    return { status, counts, coverage, tests: results.map(({ test, status, caseId, coverage }) =>
      isolated ? { test, status, caseId, coverage } : { test, status }),
      cases: selected.map(({ caseId, revision, title, junit }) => ({ caseId, revision, title,
        requiredTest: junit ?? plan.schedule?.evidence.find(e => e.caseId === caseId)?.test })) };
  }
  const group = 'surefire-' + hash(JSON.stringify([planId, executionId]));
  mkdirSync(directory, { recursive: true });
  const destination = join(directory, group);
  const staging = mkdtempSync(join(directory, '.import-'));
  try {
    writeJson(join(staging, 'run.json'), report);
    mkdirSync(destination, { recursive: true });
    try {
      renameSync(staging, join(destination, 'target'));
    } catch (error) {
      const existing = join(destination, 'target', 'run.json');
      if (!existsSync(existing)) throw error;
      const previous = JSON.parse(readFileSync(existing, 'utf8'));
      if (JSON.stringify(previous.source) !== JSON.stringify(source)) {
        throw new Error('Execution ID already used with different reports or bindings');
      }
    }
  } finally {
    rmSync(staging, { force: true, recursive: true });
  }
  return { runId: group + '/target', status, counts, unmatched, coverage };
}
