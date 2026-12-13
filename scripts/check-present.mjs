import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { delimiter, join } from 'node:path';
import { configure, listenWorkbench } from './present.mjs';

const original = process.env.PATH;
const custom = { PATH: original, JAVA_HOME: 'missing-jdk', PLAYWRIGHT_CHANNEL: 'msedge' };
await configure(custom);
assert.equal(custom.JAVA_HOME, 'missing-jdk');
assert.equal(custom.PLAYWRIGHT_CHANNEL, 'msedge');
assert.equal(process.env.PATH, original);
if (process.env.JAVA_HOME) {
  const bin = join(process.env.JAVA_HOME, 'bin');
  const inferred = { PATH: bin, PLAYWRIGHT_CHANNEL: 'chromium' };
  await configure(inferred);
  assert.ok(inferred.JAVA_HOME);
  assert.equal(inferred.PATH.split(delimiter)[0], join(inferred.JAVA_HOME, 'bin'));
}
for (const invalid of [-1, 65536, 0.5, NaN]) await assert.rejects(listenWorkbench(invalid), /端口/);
const existing = createServer((req, res) => res.end('original'));
let server;
try {
  existing.listen(0, '127.0.0.1');
  await once(existing, 'listening');
  const port = existing.address().port;
  server = await listenWorkbench(port);
  assert.equal(server.address().address, '127.0.0.1');
  assert.notEqual(server.address().port, port);
  const url = 'http://127.0.0.1:' + server.address().port;
  assert.match(await (await fetch(url)).text(), /版本回归工作台/);
  assert.equal((await (await fetch(url + '/api/replay/lang-1852')).json()).methods.length, 45);
  assert.deepEqual((await (await fetch(url + '/api/integration-benchmarks')).json()).map(b => b.cost), [115, 32]);
  assert.equal(await (await fetch('http://127.0.0.1:' + port)).text(), 'original');
  console.log('Verified process-local settings, occupied port fallback and both built-in demos.');
} finally {
  for (const service of [server, existing]) {
    service?.close();
    service?.closeAllConnections();
  }
}
