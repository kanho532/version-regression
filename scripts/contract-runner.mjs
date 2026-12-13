import { matches } from './contract-profile.mjs';
import { validatePlan } from './contract-planner.mjs';

function scalarType(value) {
  return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
}

async function execute(port, item, op) {
  const url = new URL(op.path, 'http://127.0.0.1:' + port);
  for (const [key, value] of Object.entries(item.input)) url.searchParams.set(key, String(value));
  const row = { id: item.id, status: 'ERROR', checks: [] };
  const check = (field, expected, observed, pass) => row.checks.push({ field, expected, observed, pass });
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, redirect: 'manual',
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
      for (const [name, rule] of Object.entries(op.expect.properties)) {
        if (!Object.hasOwn(body, name)) {
          if (op.expect.required.includes(name)) check(name, rule, 'missing', false);
        } else {
          const value = body[name];
          const observed = { type: scalarType(value) };
          if (typeof value === 'number' || typeof value === 'boolean') observed.value = value;
          if (rule.enum) observed.inEnum = rule.enum.includes(value);
          check(name, rule, observed, matches(rule, value));
        }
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
  if (snapshot.version !== 1 || JSON.stringify(snapshot.profile) !== JSON.stringify(profile))
    throw Error('项目提交或契约已变化，请重新生成计划');
  const plan = validatePlan(profile, snapshot.plan);
  const rows = [];
  for (const item of plan.cases) rows.push(await execute(port, item, profile.operations[item.operation]));
  return { sha: profile.sha, port: Number(port), deploymentVerified: false, rows };
}
