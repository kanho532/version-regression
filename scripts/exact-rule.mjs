import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { readProposal, fingerprint } from './plan-format.mjs';

const integer = z.number().int().safe();
const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/).refine(k => !Object.hasOwn(Object.prototype, k));
const schema = z.object({ rules: z.array(z.object({
  id: z.string().trim().min(1).max(120), path: z.string().max(512), field: key, constant: integer,
  coefficients: z.record(key, integer)
}).strict()).min(1).max(24) }).strict();

// Explicit local requirements may strengthen a response contract, never replace it.
export function addExactRules(profile, file) {
  if (file === undefined) return profile;
  return applyExactRules(profile, readFileSync(file, 'utf8'));
}

export function applyExactRules(profile, raw) {
  const { rules } = schema.parse(readProposal(raw).draft);
  if (new Set(rules.map(r => r.id)).size !== rules.length ||
      new Set(rules.map(r => r.path + '#' + r.field)).size !== rules.length)
    throw Error('独立规则编号和响应字段绑定必须唯一');
  const copy = structuredClone(profile);
  const hash = fingerprint(raw);
  for (const rule of rules) {
    const op = copy.operations.find(o => o.path === rule.path);
    const field = op?.expect.properties[rule.field];
    if (!field || !op.expect.required.includes(rule.field) || field.type !== 'integer' || field.enum)
      throw Error('独立规则需要已声明的必填整数响应字段，暂不支持枚举');
    let low = BigInt(rule.constant), high = low;
    for (const [name, coefficient] of Object.entries(rule.coefficients)) {
      const q = op.query.find(p => p.name === name);
      if (!q?.required || q.type !== 'integer' || q.minimum == null || q.maximum == null)
        throw Error('系数只能引用有上下限的必填整数参数');
      const a = BigInt(coefficient) * BigInt(q.minimum);
      const b = BigInt(coefficient) * BigInt(q.maximum);
      low += a < b ? a : b;
      high += a > b ? a : b;
    }
    if (low < BigInt(field.minimum ?? Number.MIN_SAFE_INTEGER) || high > BigInt(field.maximum ?? Number.MAX_SAFE_INTEGER))
      throw Error('独立规则的结果可能超出响应契约或安全整数范围');
    (op.exact ??= []).push({ ...rule, hash });
  }
  return copy;
}

export function exactExpectations(operation, input) {
  if (!operation.exact) return {};
  return { exact: operation.exact.map(rule => {
    const result = Object.entries(rule.coefficients).reduce((total, [key, coefficient]) =>
      total + BigInt(input[key]) * BigInt(coefficient), BigInt(rule.constant));
    return { ...rule, expected: Number(result) };
  }) };
}
