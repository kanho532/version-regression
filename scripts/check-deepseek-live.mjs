import { deepseekConfig } from './deepseek-plan.mjs';
import { generate } from './contract-planner.mjs';
import { freezeContract } from './contract-review.mjs';
import { executeContract } from './contract-runner.mjs';
import { createServer } from 'node:http';
import { once } from 'node:events';

if (process.argv[2] !== '--allow-remote') throw Error('显式授权后才会调用收费模型');
const profile = { operations: [{ path: '/books',
  query: [{ name: 'limit', required: true, type: 'integer', minimum: 1, maximum: 20 }],
  expect: { status: 200, required: ['count'], properties: { count: { type: 'integer', minimum: 0 } } }
}] };
const env = deepseekConfig({ approved: true });
const plan = freezeContract(await generate(profile, { env, allowRemote: true }));
let broken = true;
const server = createServer((req, res) => {
  const limit = Number(new URL(req.url, 'http://localhost').searchParams.get('limit'));
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ count: broken && limit === 20 ? -1 : limit }));
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const run = () => executeContract(plan, profile, server.address().port);
  const first = await run();
  broken = false;
  const fixed = await run();
  const rows = plan.plan.cases.map(({ input }, i) => ({
    limit: input.limit, before: first.rows[i].status, after: fixed.rows[i].status
  }));
  console.log(JSON.stringify({ model: plan.model, attempts: plan.attempts, usage: plan.usage, rows }));
  if (!rows.some(r => r.limit === 20 && r.before === 'FAIL') ||
      !rows.every(r => r.after === 'PASS' && (r.limit === 20 || r.before === 'PASS'))) process.exitCode = 2;
} finally {
  server.close();
}
