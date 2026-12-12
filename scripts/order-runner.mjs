import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { git, java, javac, run, writeJson } from './runtime.mjs';

const checkoutCases = {
  'TC-STOCK': { revision: 1, oracle: 'Inventory fixture contains 12 units' },
  'TC-ROUND': { revision: 1, price: '0.05', expectedCents: 9, oracle: 'R-07 total then round' },
  'TC-NORMAL': { revision: 1, price: '1.00', expectedCents: 180, oracle: 'R-07 total then round' },
};

export function supportsOrderCase({ caseId, revision }) {
  return Object.hasOwn(checkoutCases, caseId) && checkoutCases[caseId].revision === revision;
}

function buildVersion(repo, sha, directory) {
  const classes = join(directory, 'classes');
  mkdirSync(classes, { recursive: true });
  const sources = git(repo, '--no-replace-objects', 'ls-tree', '-r', '--name-only', sha, '--', 'src/main/java')
    .trim().split('\n').filter((path) => path.endsWith('.java'));
  const files = sources.map((path) => {
    assert.match(path, /^src\/main\/java\/demo\/order\/[A-Za-z]+\.java$/);
    const file = join(directory, path.split('/').at(-1));
    writeFileSync(file, git(repo, '--no-replace-objects', 'show', sha + ':' + path));
    return file;
  });
  run(javac, ['--release', '21', '-encoding', 'UTF-8', '-d', classes, ...files]);
  return classes;
}

async function startApplication(classes, sha, probe) {
  const child = spawn(java, ['-Dorder.probe=' + probe, '-cp', classes, 'demo.order.CheckoutServer', sha], {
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

function readStacks(file) {
  const contents = readFileSync(file, 'utf8').trim();
  if (!contents) return [];
  return contents.split('\n').map(line => line.split('\t').reverse().map(value => {
    const match = /^(demo\.order\.[^#]+)#(.+):(-?\d+)$/.exec(value);
    if (!match) throw Error('Invalid stack frame');
    return { type: match[1], signature: match[2], line: Number(match[3]) };
  }));
}

export async function checkCase(browser, origin, planCase, directory, probe) {
  const spec = checkoutCases[planCase.caseId];
  assert.equal(spec?.revision, planCase.revision, 'Expected a fixture runner for the selected case revision');
  mkdirSync(directory, { recursive: true });
  const context = await browser.newContext();
  const trace = join(directory, 'trace.zip');
  let tracing = false;
  let page;
  const result = {
    caseId: planCase.caseId, revision: spec.revision, oracle: spec.oracle,
    expectedCents: spec.expectedCents, status: 'ERROR', diagnostics: [],
  };
  const record = (kind, message) => {
    if (result.diagnostics.length < 20) result.diagnostics.push({ kind, message: message.slice(0, 500) });
  };

  try {
    await context.tracing.start({ screenshots: true, snapshots: true });
    tracing = true;
    if (planCase.caseId === 'TC-STOCK') {
      const response = await context.request.get(origin + '/api/stock', { timeout: 8_000 });
      assert.equal(response.status(), 200);
      const { stock } = await response.json();
      result.assertions = [{ field: 'stock', expected: 12, actual: stock }];
      result.status = stock === 12 ? 'PASS' : 'FAIL';
      return result;
    }
    page = await context.newPage();
    page.on('pageerror', error => record('SCRIPT', error.message));
    page.on('response', response => {
      if (response.status() >= 400) {
        record('HTTP', response.status() + ' ' + response.request().method() + ' ' + new URL(response.url()).pathname);
      }
    });
    page.on('requestfailed', request => record('NETWORK',
      request.method() + ' ' + new URL(request.url()).pathname + ' ' + request.failure()?.errorText));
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
  } catch (error) {
    result.error = error.message;
  } finally {
    if (page && !page.isClosed() && result.status !== 'PASS') {
      try {
        await page.screenshot({ path: join(directory, 'failure.png'), timeout: 3000 });
        result.screenshot = 'failure.png';
      } catch (error) {
        record('SCREENSHOT', error.message);
      }
    }
    try {
      if (tracing) {
        await context.tracing.stop({ path: trace });
        result.trace = 'trace.zip';
      }
    } catch (error) {
      record('TRACE', error.message);
    }
    try {
      await context.close();
    } catch (error) {
      record('CONTEXT', error.message);
    }
    if (probe) {
      try {
        result.stacks = readStacks(probe);
      } catch (error) {
        record('PROBE', error.message);
      }
    }
    writeJson(join(directory, 'result.json'), result);
  }
  return result;
}

export async function runVersion(browser, repo, label, ref, plan, output) {
  assert.equal(plan.status, 'CONFIRMED');
  const sha = git(repo, 'rev-parse', ref).trim();
  const directory = join(output, label);
  const classes = buildVersion(repo, sha, directory);
  const probe = join(directory, 'probe.tsv');
  const { child, origin } = await startApplication(classes, sha, probe);
  try {
    const identity = await fetch(origin + '/_version', { signal: AbortSignal.timeout(5_000) });
    assert.ok(identity.ok);
    assert.equal(await identity.text(), sha);
    const results = [];
    for (const planCase of plan.items.filter(item => item.selected)) {
      writeFileSync(probe, '');
      results.push(await checkCase(browser, origin, planCase, join(directory, planCase.caseId), probe));
    }
    const report = { label, sha, planId: plan.planId, dataset: 'order-fixture/1',
      browser: browser.version(), finishedAt: new Date().toISOString(), results };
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
