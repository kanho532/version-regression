import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { checkCase } from './order-runner.mjs';

const server = createServer((req, res) => {
  if (req.url !== '/') {
    res.writeHead(503).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html' }).end(`
    <label>Unit price<select><option>0.05</option></select></label>
    <button onclick="submitOrder()">Place order</button>
    <output data-testid="order-id"></output>
    <script>
      async function submitOrder() {
        await fetch('/api/orders?private=omitted', { method: 'POST' });
        document.querySelector('output').textContent = 'invalid-order';
        throw Error('Order could not be saved');
      }
    </script>`);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  for (const denyArtifacts of [false, true]) {
    const directory = mkdtempSync(join(tmpdir(), 'order-errors-'));
    if (denyArtifacts) {
      for (const file of ['failure.png', 'trace.zip']) mkdirSync(join(directory, file));
    }
    const result = await checkCase(browser, origin, { caseId: 'TC-ROUND', revision: 1 }, directory);
    assert.equal(result.status, 'ERROR');
    assert.match(result.error, /invalid-order/);
    assert.ok(result.diagnostics.some(d => d.kind === 'HTTP' && d.message === '503 POST /api/orders'));
    assert.ok(result.diagnostics.some(d => d.kind === 'SCRIPT' && d.message.includes('could not be saved')));
    if (denyArtifacts) {
      assert.ok(result.diagnostics.some(d => d.kind === 'SCREENSHOT'));
      assert.ok(result.diagnostics.some(d => d.kind === 'TRACE'));
    } else {
      assert.equal(result.screenshot, 'failure.png');
      assert.equal(result.trace, 'trace.zip');
    }
    assert.deepEqual(JSON.parse(readFileSync(join(directory, 'result.json'), 'utf8')), result);
  }
  console.log('Verified HTTP and script diagnostics, error screenshots and original error preservation.');
} finally {
  await browser?.close();
  server.close();
}
