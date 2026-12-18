import { addExactRules } from './exact-rule.mjs';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { readProposal } from './plan-format.mjs';
import { git, java, root, run } from './runtime.mjs';

const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/)
  .refine(name => !Object.hasOwn(Object.prototype, name));
const integer = z.number().int().safe();
const field = z.object({
  type: z.enum(['integer', 'number', 'string', 'boolean']),
  minimum: integer.optional(), maximum: integer.optional(),
  enum: z.array(z.union([z.string().max(64), integer, z.boolean()])).min(1).max(20).optional(),
  description: z.string().optional(), example: z.unknown().optional()
}).strict().transform(({ type, minimum, maximum, enum: values }) => ({
  type, ...(minimum != null && { minimum }), ...(maximum != null && { maximum }),
  ...(values && { enum: values })
})).refine(rule => {
  if (rule.minimum != null || rule.maximum != null) {
    if (!['integer', 'number'].includes(rule.type) || rule.minimum > rule.maximum) return false;
  }
  return !rule.enum || rule.enum.every(value => matches(rule, value));
});

export function matches(rule, value) {
  const correct = rule.type === 'integer' ? Number.isSafeInteger(value)
    : typeof value === rule.type && (rule.type !== 'number' || Number.isFinite(value));
  return correct && (rule.minimum == null || value >= rule.minimum)
    && (rule.maximum == null || value <= rule.maximum)
    && (!rule.enum || rule.enum.includes(value));
}

const parameter = z.object({
  in: z.literal('query'), name: key, required: z.boolean().default(false),
  schema: field, description: z.string().optional(), example: z.unknown().optional()
}).strict();
const response = z.object({
  type: z.literal('object'), required: z.array(key).nonempty(),
  properties: z.record(key, field), description: z.string().optional(), example: z.unknown().optional()
}).strict();

function normalize(path, entry, security, servers) {
  if (!/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\/?$/.test(path) || entry.$ref)
    throw Error('路径含模板或引用');
  const op = entry.get;
  if (servers !== undefined && (!Array.isArray(servers) || servers.some(server => server?.url !== '/')))
    throw Error('仅支持根路径服务，请核对 OpenAPI 全局 servers 配置');
  if (!op || op.requestBody || op.$ref || op.deprecated || op.servers || entry.servers
      || !Array.isArray(op.security ?? security) || (op.security ?? security).length)
    throw Error('仅支持无鉴权、无请求体的 GET');
  const statuses = Object.keys(op.responses ?? {}).filter(s => s.startsWith('2'));
  if (statuses.join() !== '200') throw Error('需要唯一的 200 成功响应');
  const content = op.responses[200]?.content ?? {};
  if (Object.keys(content).join() !== 'application/json') throw Error('需要唯一的 JSON 响应格式');
  const parsed = response.safeParse(content['application/json']?.schema);
  if (!parsed.success || parsed.data.required.some(k => !Object.hasOwn(parsed.data.properties, k)))
    throw Error('需要内联 JSON 对象和已定义的必填标量字段');
  const params = z.array(parameter).max(8).safeParse([...(entry.parameters ?? []), ...(op.parameters ?? [])]);
  if (!params.success || new Set(params.data.map(p => p.name)).size !== params.data.length)
    throw Error('需要名称唯一的简单查询参数');
  const { required, properties } = parsed.data;
  return { path, query: params.data.map(({ name, required, schema }) => ({ name, required, ...schema })),
    expect: { status: 200, required, properties } };
}

export function inspectContract(repo, revision = 'HEAD', file, options = {}) {
  return addExactRules(inspectProfile(repo, revision, file, options), options.exact);
}

function inspectProfile(repo, revision, file, { spring, rules, module }) {
  const cmd = (...args) => git(repo, '--no-replace-objects', ...args);
  const sha = cmd('rev-parse', '--verify', '--end-of-options', revision + '^{commit}').trim();
  const names = cmd('ls-tree', '-r', '--name-only', '-z', sha).split('\0');
  const candidates = names.filter(name => /(^|\/)(openapi|swagger)\.json$/i.test(name));
  if (file && (spring || rules || module)) throw Error('源码模式不能同时指定契约文件');
  if (!file && (spring || rules || module || !candidates.length)) return inspectSpring(repo, sha, rules, module);
  if (!file && candidates.length !== 1) throw Error('请指定一个契约文件。发现 ' + candidates.length + ' 个候选');
  file ??= candidates[0];
  if (!names.includes(file) || !file.endsWith('.json')) throw Error('提交中不存在指定的 JSON 文件');
  const raw = cmd('cat-file', 'blob', sha + ':' + file);
  return inspectOpenApi(raw, sha, file);
}

export function inspectOpenApi(raw, sha, file) {
  const doc = JSON.parse(raw.replace(/^\uFEFF/, ''));
  if (!/^3\.[01]\./.test(doc.openapi) || !doc.paths) throw Error('需要 OpenAPI 3.0 或 3.1 JSON');
  const operations = [], skipped = [];
  for (const [path, entry] of Object.entries(doc.paths)) {
    for (const method of ['post', 'put', 'patch', 'delete', 'options', 'head', 'trace']) {
      if (entry?.[method]) skipped.push({ path, method, reason: '仅执行 GET' });
    }
    if (!entry?.get && !entry?.$ref) continue;
    try {
      operations.push(normalize(path, entry, doc.security ?? [], doc.servers));
    } catch (error) {
      skipped.push({ path, method: 'get', reason: error.message });
    }
  }
  return { sha, file, contractHash: createHash('sha256').update(raw).digest('hex'), operations, skipped };
}

const rulesSchema = z.object({
  rules: z.array(z.object({
    id: z.string().trim().min(1).max(120), path: z.string().min(1), response
  }).strict()).nonempty()
}).strict();

export function inspectSpring(repo, sha, rulesFile, module = '') {
  const result = JSON.parse(run(java, ['-jar', join(root, 'target', 'version-regression.jar'),
    '--spring', repo, sha, ...(module ? [module] : [])], { maxBuffer: 8 * 1024 * 1024 }));
  if (result.sha !== sha) throw Error('源码提交不匹配');
  const raw = rulesFile ? readFileSync(rulesFile, 'utf8') : '';
  const rules = rulesFile ? rulesSchema.parse(readProposal(raw).draft).rules : [];
  const byPath = new Map(rules.map(rule => [rule.path, rule]));
  if (byPath.size !== rules.length || new Set(rules.map(rule => rule.id)).size !== rules.length)
    throw Error('规则编号和路径必须分别唯一');
  const operations = [];
  const skipped = result.diagnostics.map(reason => ({ reason }));
  const seen = new Set(), ambiguous = new Set();
  for (const { path } of result.routes) {
    if (seen.has(path)) ambiguous.add(path);
    seen.add(path);
  }
  for (const route of result.routes) {
    const { path, file, line, method, controller } = route;
    const rule = byPath.get(path);
    const skip = reason => skipped.push({ path, file, line, reason });
    if (ambiguous.has(path)) {
      skip('多个控制器映射到同一路径');
      continue;
    }
    if (!rule) {
      skip('缺少独立的响应规则，待确认');
      continue;
    }
    const parameters = route.query.map(({ name, required, type, minimum, maximum }) => ({
      name, required, in: 'query', schema: { type,
        ...(minimum != null && { minimum }), ...(maximum != null && { maximum }) }
    }));
    const responses = { 200: { content: { 'application/json': { schema: rule.response } } } };
    try {
      const op = normalize(path, { get: { parameters, responses } }, []);
      operations.push({ ...op, evidence: { ruleId: rule.id, controller, method, file, line } });
    } catch (error) {
      skip(error.message);
    }
  }
  for (const rule of rules) {
    if (!seen.has(rule.path)) skipped.push({ path: rule.path, reason: '规则未匹配源码入口' });
  }
  return { sha, module, source: 'SPRING', contractHash: createHash('sha256').update(raw).digest('hex'),
    candidates: result.routes, operations, skipped };
}
