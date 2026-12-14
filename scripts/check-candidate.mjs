import { readFileSync } from 'node:fs';
import { recognizePlan } from './contract-planner.mjs';
import { describeIssues } from './plan-format.mjs';

// CLI preflight only. Compile against verified project evidence without persisting or approving the result.
export function checkCandidate(profile, path, compile) {
  if (!path) throw Error('检查需要 --candidate 计划文件');
  const raw = readFileSync(path, 'utf8');
  try {
    const { format, plan } = recognizePlan(profile, raw);
    const result = compile({ version: 1, profile, plan }, profile);
    return { valid: true, format, ...(profile.source === 'PAGE' ? { manifest: result } : { review: result }) };
  } catch (error) {
    process.exitCode = 2;
    return { valid: false, issues: describeIssues(error) };
  }
}
