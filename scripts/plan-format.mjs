import { createHash } from 'node:crypto';

export function fingerprint(value) {
  return createHash('sha256').update(value).digest('hex');
}

// JSON.parse accepts repeated keys and retains the last value. Reject ambiguous plans.
// First parse the complete text, then scan only structural tokens and quoted strings.
export function readProposal(raw) {
  if (typeof raw !== 'string' || raw.length > 64000) throw Error('只接受 64000 字以内的 JSON 文本');
  const trimmed = raw.trim();
  const block = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed);
  const json = block ? block[1].trim() : trimmed;
  let draft;
  try { draft = JSON.parse(json); } catch { throw Error('请只输出一个完整的 JSON 对象'); }
  const scopes = [];
  for (const match of json.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}\[\]]/g)) {
    const token = match[0];
    if (token === '{' || token === '[') scopes.push(new Set());
    if (scopes.length > 8) throw Error('JSON 嵌套过深');
    if (token === '}' || token === ']') scopes.pop();
    if (token.endsWith(':')) {
      const field = JSON.parse(token.slice(0, -1));
      const fields = scopes.at(-1);
      if (fields.has(field)) throw Error('JSON 存在重复字段');
      if (['__proto__', 'constructor', 'prototype'].includes(field)) throw Error('JSON 含保留字段');
      fields.add(field);
    }
  }
  return { format: block ? 'FENCED_JSON' : 'JSON', draft };
}

export function describeIssues(error) {
  if (!Array.isArray(error.issues)) return [error.message.slice(0, 240)];
  return error.issues.slice(0, 8).map(issue => {
    const path = issue.path.map(part => typeof part === 'number' ? '[' + part + ']' : '.' + part).join('');
    const hint = issue.code === 'unrecognized_keys'
      ? '删除多余字段 ' + issue.keys.join(', ') : issue.message;
    return ('$' + path + ' ' + hint).slice(0, 240);
  });
}
