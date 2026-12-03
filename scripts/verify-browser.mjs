import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import { createFixture } from './create-fixture.mjs';
import { analyze, git, java, javac, root, run, writeJson } from './runtime.mjs';

const checkoutCases = {
  'TC-ROUND': { revision: 1, price: '0.05', expectedCents: 9, oracle: 'R-07 total then round' },
  'TC-NORMAL': { revision: 1, price: '1.00', expectedCents: 180, oracle: 'R-07 total then round' },
};

function buildVersion(repo, sha, directory) {
  const classes = join(directory, 'classes');
  mkdirSync(classes, { recursive: true });
  const sources = git(repo, 'ls-tree', '-r', '--name-only', sha, '--', 'src/main/java')
    .trim().split('\n').filter((path) => path.endsWith('.java'));
  const files = sources.map((path) => {
    assert.match(path, /^src\/main\/java\/demo\/order\/[A-Za-z]+\.java$/);
    const file = join(directory, path.split('/').at(-1));
    writeFileSync(file, git(repo, 'show', sha + ':' + path));
    return file;
  });
  run(javac, ['--release', '21', '-encoding', 'UTF-8', '-d', classes, ...files]);
  return classes;
}

async function startApplication(classes, sha) {
  const child = spawn(java, ['-cp', classes, 'demo.order.CheckoutServer', sha], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: child.stdout });
  try {
    const [ready] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
    const port = /^READY (\d+)$/.exec(ready)?.[1];
    assert.ok(port, 'Expected loopback application startup line');
    return { child, origin: 'http://127.0.0.1:' + port };
  } catch (error) {
    child.kill();
    throw error;
  } finally {
    lines.close();
    child.stdout.resume();
  }
}

async function checkCase(browser, origin, planCase, directory) {
  const spec = checkoutCases[planCase.caseId];
  assert.equal(spec?.revision, planCase.revision, 'Expected a fixture runner for the selected case revision');
  mkdirSync(directory, { recursive: true });
  const context = await browser.newContext();
  const trace = join(directory, 'trace.zip');
  let tracing = false;
  const result = {
    caseId: planCase.caseId, revision: spec.revision, oracle: spec.oracle,
    expectedCents: spec.expectedCents, status: 'ERROR',
  };

  try {
    await context.tracing.start({ screenshots: true, snapshots: true });
    tracing = true;
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    await page.goto(origin);
    await page.getByLabel('Unit price').selectOption(spec.price);
    await page.getByRole('button', { name: 'Place order' }).click();
    const idOutput = page.getByTestId('order-id');
    await idOutput.waitFor({ state: 'visible' });
    result.orderId = await idOutput.innerText();
    assert.match(result.orderId, /^[0-9a-f-]{36}$/);
    const amount = page.getByTestId('order-total');
    await amount.waitFor({ state: 'visible' });
    result.uiTotal = await amount.innerText();
    const details = await context.request.get(origin + '/api/orders/' + result.orderId, { timeout: 8_000 });
    assert.equal(details.status(), 200, 'Order details should be available');
    const data = await details.json();
    assert.equal(data.id, result.orderId);
    assert.ok(Number.isInteger(data.totalCents), 'Order details should report amount in integer cents');
    result.apiTotalCents = data.totalCents;
    const expectedDisplay = (spec.expectedCents / 100).toFixed(2);
    result.assertions = [
      { field: 'uiTotal', expected: expectedDisplay, actual: result.uiTotal },
      { field: 'apiTotalCents', expected: spec.expectedCents, actual: result.apiTotalCents },
    ];
    result.status = result.assertions.every(({ expected, actual }) => expected === actual) ? 'PASS' : 'FAIL';
    if (result.status === 'FAIL') {
      await page.screenshot({ path: join(directory, 'failure.png') });
      result.screenshot = 'failure.png';
    }
  } catch (error) {
    result.error = error.message;
  } finally {
    try {
      if (tracing) {
        await context.tracing.stop({ path: trace });
        result.trace = 'trace.zip';
      }
    } finally {
      await context.close();
      writeJson(join(directory, 'result.json'), result);
    }
  }
  return result;
}

async function runVersion(browser, repo, label, ref, plan, output) {
  const sha = git(repo, 'rev-parse', ref).trim();
  const directory = join(output, label);
  const classes = buildVersion(repo, sha, directory);
  const { child, origin } = await startApplication(classes, sha);
  try {
    const identity = await fetch(origin + '/_version', { signal: AbortSignal.timeout(5_000) });
    assert.ok(identity.ok);
    assert.equal(await identity.text(), sha);
    const results = [];
    for (const planCase of plan.recommendations) {
      results.push(await checkCase(browser, origin, planCase, join(directory, planCase.caseId)));
    }
    const report = { label, sha, dataset: 'order-fixture/1', browser: browser.version(), results };
    writeJson(join(directory, 'run.json'), report);
    return report;
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit', { signal: AbortSignal.timeout(5_000) });
      child.kill();
      await exited;
    }
  }
}

const repo = createFixture();
const plan = analyze(repo, 'baseline', 'defect');
assert.deepEqual(plan.recommendations.map(({ caseId }) => caseId).sort(), ['TC-NORMAL', 'TC-ROUND']);
const runRoot = join(root, '.local', 'runs');
mkdirSync(runRoot, { recursive: true });
const output = mkdtempSync(join(runRoot, 'checkout-'));
writeJson(join(output, 'plan.json'), plan);
console.log('Evidence: ' + output);

const channel = process.env.PLAYWRIGHT_CHANNEL;
const browser = await chromium.launch(channel ? { channel } : {});
try {
  const stages = [
    ['baseline', 'baseline', 'PASS', '0.09', 9],
    ['defect-first', 'defect', 'FAIL', '0.10', 10],
    ['defect-repeat', 'defect', 'FAIL', '0.10', 10],
    ['fixed', 'fixed', 'PASS', '0.09', 9],
  ];
  for (const [label, ref, status, ui, cents] of stages) {
    const result = await runVersion(browser, repo, label, ref, plan, output);
    const round = result.results.find(({ caseId }) => caseId === 'TC-ROUND');
    const normal = result.results.find(({ caseId }) => caseId === 'TC-NORMAL');
    console.log(label + ': ' + round.status + ', UI=' + round.uiTotal + ', API=' + round.apiTotalCents);
    assert.deepEqual([round.status, round.uiTotal, round.apiTotalCents], [status, ui, cents]);
    assert.equal(normal?.status, 'PASS', JSON.stringify(normal));
  }
} finally {
  await browser.close();
}
