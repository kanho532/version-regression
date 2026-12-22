import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fingerprint } from './plan-format.mjs';
import { generatedArchive } from './runtime.mjs';

const digest = value => fingerprint(JSON.stringify(value));
const directory = folder => join(folder ?? generatedArchive(), 'model-traces');

export function saveTrace({ model, provider, promptHash, profile, attempts, replies, usage, outcome, plan, started, request }) {
  const trace = {
    version: 1, requestId: randomUUID(), time: new Date(started).toISOString(), durationMs: Date.now() - started,
    provider, model, promptHash, profileHash: digest(profile), outcome, usage, attempts, replies,
    ...(plan && { planHash: digest(plan) })
  };
  const traceId = digest(trace);
  const dir = directory();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, traceId + '.json'), JSON.stringify(trace, null, 2), { flag: 'wx', mode: 0o600 });
  if (request) {
    try {
      writeFileSync(join(dir, traceId + '.request.json'), JSON.stringify(request, null, 2), { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  return traceId;
}

export function readTrace(traceId, folder) {
  if (!/^[a-f0-9]{64}$/.test(traceId) || typeof traceId !== 'string') throw Error('模型记录编号无效');
  let trace;
  try {
    trace = JSON.parse(readFileSync(join(directory(folder), traceId + '.json'), 'utf8'));
  } catch {
    throw Error('找不到模型记录或文件损坏');
  }
  if (digest(trace) !== traceId || trace.version !== 1 || trace.replies.length !== trace.attempts.length ||
      trace.replies.some((s, i) => s !== null && fingerprint(s) !== trace.attempts[i].replyHash))
    throw Error('模型记录摘要校验失败');
  return trace;
}

export function checkTrace(snapshot, folder) {
  if (!snapshot.traceId) return;
  const trace = readTrace(snapshot.traceId, folder);
  if (trace.outcome !== 'ACCEPTED' || trace.model !== snapshot.model || trace.promptHash !== snapshot.promptHash ||
      trace.profileHash !== digest(snapshot.profile) || trace.planHash !== digest(snapshot.plan) ||
      !isDeepStrictEqual(trace.attempts, snapshot.attempts) || !isDeepStrictEqual(trace.usage, snapshot.usage ?? {}))
    throw Error('模型记录与清单不一致');
  return { traceId: snapshot.traceId, provider: trace.provider, durationMs: trace.durationMs, time: trace.time };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(readTrace(process.argv[2]), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
