import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { projects } from './analysis-service.mjs';
import { runVersion, supportsOrderCase } from './order-runner.mjs';
import { PlanStore } from './plans.mjs';
import { git, root, writeJson } from './runtime.mjs';
import { reconcile } from './history.mjs';

const plans = new PlanStore();
const archive = join(root, '.local', 'runs');
const read = path => JSON.parse(readFileSync(path, 'utf8'));

function requestLocation(requestId) {
  const key = createHash('sha256').update(requestId).digest('hex');
  const group = 'request-' + key;
  const directory = join(archive, group);
  return { directory, runId: group + '/target', claim: join(directory, 'request.json') };
}

export function requestStatus({ requestId }) {
  const { directory, runId, claim } = requestLocation(requestId);
  const { planId, targetSha, pid } = read(claim);
  const file = join(directory, 'target', 'run.json');
  if (existsSync(file)) {
    const run = read(file);
    const { status, counts } = reconcile(plans.read(planId), run);
    return { runId, planId, targetSha, status, counts, error: run.error };
  }
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error.code === 'ESRCH') return { runId, planId, targetSha, status: 'INTERRUPTED' };
    throw error;
  }
  return { runId, planId, targetSha, status: 'RUNNING' };
}

async function runnerFor(plan, selected) {
  const project = (await projects()).find(entry => entry.id === plan.analysis.projectId);
  const registered = !plan.analysis.module && Array.isArray(project?.orderFixtureCommits)
    && project.orderFixtureCommits.includes(plan.analysis.targetSha);
  const unsupported = selected.filter(item => !supportsOrderCase(item)).map(({ caseId, revision }) => ({ caseId, revision }));
  return { project, registered, unsupported };
}

export async function executionOptions({ planId }) {
  const plan = plans.read(planId);
  const selected = plans.execution(planId, plan.analysis.targetSha);
  const { registered, unsupported } = await runnerFor(plan, selected);
  return { registered, unsupported, canRun: registered && !unsupported.length };
}

export async function runPlan({ requestId, planId, targetSha }) {
  const { directory, claim } = requestLocation(requestId);
  function existing() {
    const previous = requestStatus({ requestId });
    if (previous.planId !== planId || previous.targetSha !== targetSha) {
      throw new Error('Request ID already bound to another plan or target');
    }
    return previous;
  }
  if (existsSync(claim)) return existing();
  const plan = plans.read(planId);
  const selected = plans.execution(planId, targetSha);
  const { project, registered, unsupported } = await runnerFor(plan, selected);
  if (!registered) {
    throw new Error('Target is not registered for the order fixture runner');
  }
  const repo = resolve(root, project.repo);
  if (git(repo, '--no-replace-objects', 'rev-parse', targetSha + '^{commit}').trim() !== targetSha) {
    throw new Error('Target commit unavailable');
  }
  if (unsupported.length) throw new Error('Unsupported order fixture case: ' + unsupported[0].caseId);
  mkdirSync(directory, { recursive: true });
  const claimPayload = JSON.stringify({ planId, targetSha, pid: process.pid });
  const temporary = join(directory, 'claim-' + randomUUID());
  writeFileSync(temporary, claimPayload, { flag: 'wx' });
  try {
    linkSync(temporary, claim);
  } catch (error) {
    if (error.code === 'EEXIST') return existing();
    if (['EPERM', 'EXDEV', 'ENOTSUP', 'ENOSYS'].includes(error.code)) {
      try {
        writeFileSync(claim, claimPayload, { flag: 'wx' });
      } catch (fallback) {
        if (fallback.code === 'EEXIST') return existing();
        throw fallback;
      }
    } else {
      throw error;
    }
  } finally {
    unlinkSync(temporary);
  }
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
    await runVersion(browser, repo, 'target', targetSha, plan, directory);
  } catch (error) {
    const target = join(directory, 'target');
    mkdirSync(target, { recursive: true });
    writeJson(join(target, 'run.json'), { planId, sha: targetSha, results: [],
      error: error.message, finishedAt: new Date().toISOString() });
  } finally {
    await browser?.close();
  }
  return requestStatus({ requestId });
}
