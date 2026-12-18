import { matches } from './contract-profile.mjs';
import { reviewContract } from './contract-review.mjs';

export function scalarType(value) {
  return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
}

export async function executeStep(port, item) {
  const [step] = item.steps;
  const url = new URL(step.resource, 'http://127.0.0.1:' + port);
  if (!Number.isInteger(Number(port)) || Number(port) < 1 || Number(port) > 65535 ||
      url.origin !== 'http://127.0.0.1:' + Number(port) || step.method !== 'GET' || step.accept !== 'application/json')
    throw Error('只允许向指定本机端口发送已审核的 GET 请求');
  const row = { id: item.id, status: 'ERROR', checks: [], step, requirement: item.requirement,
    oracleSource: item.oracle.source, cleanup: 'NOT_REQUIRED_BY_PLAN' };
  const check = (field, expected, observed, pass) => row.checks.push({ field, expected, observed, pass });
  try {
    const res = await fetch(url, { method: step.method, headers: { Accept: step.accept }, redirect: 'manual',
      signal: AbortSignal.timeout(5000) });
    check('status', 200, res.status, res.status === 200);
    if (res.status !== 200) {
      await res.body?.cancel();
      return { ...row, status: 'REVIEW', reason: '未收到成功响应，需核对业务前提与服务状态' };
    }
    const json = /^application\/json\s*(;|$)/i.test(res.headers.get('content-type') ?? '');
    check('content-type', 'application/json', json ? 'application/json' : 'other', json);
    if (!json) {
      await res.body?.cancel();
      return { ...row, status: 'FAIL' };
    }
    const parts = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > 1048576) throw Error('Response too large');
      parts.push(chunk);
    }
    let body;
    try { body = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch {
      check('body', 'JSON', 'invalid', false);
      return { ...row, status: 'FAIL' };
    }
    check('body', 'object', scalarType(body), scalarType(body) === 'object');
    if (scalarType(body) === 'object') {
      for (const [name, rule] of Object.entries(item.oracle.properties)) {
        if (!Object.hasOwn(body, name)) {
          if (item.oracle.required.includes(name)) check(name, rule, 'missing', false);
        } else {
          const value = body[name];
          const observed = { type: scalarType(value) };
          if (typeof value === 'number' || typeof value === 'boolean') observed.value = value;
          if (rule.enum) observed.inEnum = rule.enum.includes(value);
          check(name, rule, observed, matches(rule, value));
        }
      }
      for (const { id, field, expected } of item.oracle.exact ?? []) {
        const value = body[field];
        check('exact:' + id, expected, Number.isSafeInteger(value) ? value : 'not-integer', value === expected);
      }
    }
    row.status = row.checks.every(c => c.pass) ? 'PASS' : 'FAIL';
  } catch {
    row.reason = '请求失败、超时或响应超过 1 MiB';
  }
  return row;
}

export async function executeContract(snapshot, profile, port) {
  if (!/^[1-9]\d{0,4}$/.test(String(port)) || Number(port) > 65535) throw Error('本机端口无效');
  if (profile.source === 'HTTP_PAIR') throw Error('双版本计划不能在未核实的端口上运行');
  const review = reviewContract(snapshot, profile);
  const rows = [];
  for (const item of review.cases) rows.push(await executeStep(port, item));
  return { sha: profile.sha, port: Number(port), deploymentVerified: false, rows };
}
