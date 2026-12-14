import { zodToJsonSchema } from 'zod-to-json-schema';
import { describeIssues } from './plan-format.mjs';
import { z } from 'zod';
import { matches } from './contract-profile.mjs';

const text = z.string().trim().min(1).max(240);
const proposal = z.object({
  objective: text,
  cases: z.array(z.object({
    id: z.string().regex(/^TC-[A-Za-z0-9_-]{1,40}$/),
    title: text, risk: text, priority: z.enum(['P0', 'P1', 'P2']),
    kind: z.enum(['normal', 'boundary']), operation: z.number().int().nonnegative(),
    input: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
      z.union([z.number().finite(), z.string().min(1).max(128), z.boolean()]))
  }).strict()).min(1).max(24)
}).strict();

// Structural constraints come from the parser. Specialize each operation with its own input and bounds.
function variant({ path, query }, operation) {
  const properties = {}, required = [], bounds = [];
  for (const { name, required: mandatory, type, minimum, maximum, enum: choices } of query) {
    if (mandatory) required.push(name);
    properties[name] = { type, ...(minimum != null && { minimum }), ...(maximum != null && { maximum }),
      ...(choices && { enum: [...new Set(choices)] }) };
    const limits = [...new Set([minimum, maximum])].filter(x => x != null);
    if (limits.length) bounds.push({ type: 'object', required: [name], properties: { [name]: { enum: limits } } });
  }
  return {
    title: path, type: 'object', properties: {
      operation: { const: operation }, input: { type: 'object', properties, required, additionalProperties: false }
    },
    if: { properties: { kind: { const: 'boundary' } } },
    then: { properties: { input: bounds.length ? { anyOf: bounds } : false } }
  };
}

export function candidateSchema({ operations, source }) {
  if (!operations.length || operations.length > 24) return false;
  const schema = zodToJsonSchema(proposal, { target: 'jsonSchema7', $refStrategy: 'none' });
  schema.title = 'Version regression candidate v1';
  schema.description = '编号和请求必须各自唯一。候选仍须经过本地校验和审批。';
  const list = schema.properties.cases;
  list.minItems = operations.length;
  if (source === 'JAVA_SCALAR') list.minItems = list.maxItems = 8;
  list.items.oneOf = operations.map(variant);
  list.allOf = operations.map((_, operation) => ({
    contains: { type: 'object', properties: { operation: { const: operation } } }
  }));
  return schema;
}

export function validatePlan(profile, draft) {
  const plan = proposal.parse(draft);
  if (profile.source === 'JAVA_SCALAR' && plan.cases.length !== 8) throw Error('本实验要求恰好 8 个不同输入');
  const requests = new Set(), ids = new Set(), covered = new Set(), issues = [];
  for (const [index, item] of plan.cases.entries()) {
    const issue = (key, message) => issues.push({ path: ['cases', index, key], message });
    if (ids.has(item.id)) issue('id', '编号重复');
    ids.add(item.id);
    const op = profile.operations[item.operation];
    if (!op) {
      issue('operation', '未知接口');
      continue;
    }
    covered.add(item.operation);
    const before = issues.length;
    for (const key of Object.keys(item.input)) {
      if (!op.query.some(q => q.name === key)) issue('input', '未知参数 ' + key);
    }
    const params = new URLSearchParams();
    let boundary = false;
    for (const rule of op.query) {
      if (!Object.hasOwn(item.input, rule.name)) {
        if (rule.required) issue('input', '缺少必填参数 ' + rule.name);
        continue;
      }
      const value = item.input[rule.name];
      if (!matches(rule, value)) issue('input', '参数不符合契约 ' + rule.name);
      if (value === rule.minimum || value === rule.maximum) boundary = true;
      params.set(rule.name, String(value));
    }
    if (issues.length !== before) continue;
    if (item.kind === 'boundary' && !boundary) issue('kind', '边界测试未命中数值上下限');
    const request = op.path + '?' + params.toString();
    if (requests.has(request)) issue('input', '请求重复');
    requests.add(request);
  }
  if (covered.size !== profile.operations.length) issues.push({ path: ['cases'], message: '未覆盖接口序号 ' +
    profile.operations.map((_, i) => i).filter(i => !covered.has(i)).join(',') });
  if (issues.length) {
    const error = Error(describeIssues({ issues }).join(' / '));
    error.issues = issues;
    throw error;
  }
  return plan;
}
