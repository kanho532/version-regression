import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { chromium } from 'playwright';
import { git, root } from './runtime.mjs';
import { projectEvidence } from './project-evidence.mjs';

const dir = mkdtempSync(join(tmpdir(), 'project-evidence-'));
const repo = join(dir, 'repo');
mkdirSync(repo);
process.env.REGRESSION_PROJECTS = join(dir, 'projects.json');
process.env.VR_GENERATED_ARCHIVE = join(dir, 'archive');
const { workbench } = await import('./workbench.mjs');
const server = workbench();
const client = new Client({ name: 'entry-test', version: '1' });
const ui = process.argv.includes('--ui');
let browser;
try {
  const projectId = 'fresh';
  writeFileSync(process.env.REGRESSION_PROJECTS, JSON.stringify([{ id: projectId, repo, catalog: 'fixtures/empty-catalog.json' }]));
  git(repo, 'init', '-q');
  function write(file, text) {
    const path = join(repo, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  function commit(label) {
    git(repo, 'add', '-A');
    git(repo, '-c', 'user.name=Test', '-c', 'user.email=local@example.invalid', '-c', 'commit.gpgSign=false', 'commit', '-qm', label);
    git(repo, 'tag', label);
    return git(repo, 'rev-parse', 'HEAD').trim();
  }
  const doc = maximum => JSON.stringify({ openapi: '3.0.3', paths: {
    '/vacancies': { get: { description: 'PRIVATE', parameters: [
      { name: 'n', in: 'query', required: true, schema: { type: 'integer', minimum: 1, maximum } }
    ], responses: { 200: { content: { 'application/json': { schema: {
      type: 'object', required: ['left'], properties: { left: { type: 'integer', minimum: 0 } }
    } } } } } } }, '/booking': { post: {} }
  } });
  write('api/openapi.json', doc(10));
  write('old.htm', '');
  write('tickets.html', '<script>throw Error("PRIVATE")</script>');
  write('api/service.mjs', 'throw Error("PRIVATE")');
  write('docs/swagger.yaml', 'openapi: 3.0');
  write('api/src/main/java/demo/Rooms.java', `package demo;
import org.springframework.web.bind.annotation.*;
@RestController
class Rooms {
    @GetMapping("/rooms") public Object lookup() { return null; }
}`);
  write('api/src/test/java/demo/RoomsTest.java', `package demo;
import org.junit.jupiter.api.Test;
class RoomsTest {
    @Test void freeRooms() { new Rooms().lookup(); }
}`);
  const base = commit('before');
  unlinkSync(join(repo, 'old.htm'));
  write('api/openapi.json', doc(12));
  write('extra/openapi.json', '{bad-json');
  write('tickets.html', '<script>throw Error("PRIVATE TARGET")</script>');
  write('new.html', '');
  const target = commit('after');
  write('api/openapi.json', doc(99));
  write('uncommitted.html', '');
  const scope = { projectId, base, target };
  await assert.rejects(projectEvidence({ ...scope, base: 'after' }), /不同/);
  await assert.rejects(projectEvidence({ ...scope, projectId: 'unknown' }), /未登记/);
  await assert.rejects(projectEvidence({ ...scope, module: '../outside' }));
  await assert.rejects(projectEvidence({ ...scope, repo: '/any' }));
  const data = await projectEvidence({ projectId, base: 'before', target: 'after' });
  assert.deepEqual([data.base, data.target], [base, target]);
  assert.equal(data.catalog.count, 0);
  assert.equal(data.execution, 'NOT_RUN');
  const find = file => data.entries.find(e => e.file === file);
  assert.equal(find('old.htm').status, 'DELETED');
  assert.equal(find('new.html').status, 'ADDED');
  assert.equal(find('tickets.html').action, 'PREVIEW_FORMS');
  assert.equal(find('uncommitted.html'), undefined);
  assert.equal(find('api/service.mjs').status, 'UNCHANGED');
  assert.match(find('extra/openapi.json').reason, /解析失败/);
  assert.match(find('docs/swagger.yaml').reason, /转换/);
  const api = find('api/openapi.json');
  assert.equal(api.routes[0].status, 'MODIFIED');
  assert.match(api.reason, /契约已变化/);
  assert.equal(api.target.operations[0].query[0].maximum, 12);
  assert.equal(api.target.skipped[0].path, '/booking');
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE|uncommitted/);
  for (const side of [data.java[0].base, data.java[0].target]) {
    assert.deepEqual(side.issues, []);
    assert.equal(side.spring.candidates[0].path, '/rooms');
    assert.match(side.spring.skipped[0].reason, /独立/);
    assert.equal(side.junit.methods[0].test, 'demo.RoomsTest#freeRooms');
  }
  console.log('Verified contract and file changes, unsupported routes, Spring and JUnit discovery, immutable refs and zero bindings.');
  if (ui) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port;
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, 'scripts/agent.mjs')],
      env: { REGRESSION_PROJECTS: process.env.REGRESSION_PROJECTS, JAVA_HOME: process.env.JAVA_HOME || '' } }));
    const actual = await client.callTool({ name: 'inspect_project_pair', arguments: scope }, undefined, { timeout: 90000 });
    assert.deepEqual(actual.structuredContent, JSON.parse(JSON.stringify(data)));
    browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
    const page = await browser.newPage({ viewport: { width: 390, height: 810 } });
    page.setDefaultTimeout(30000);
    await page.goto(url);
    const node = id => page.locator('#' + id);
    await node('generated-open').click();
    await node('inspect-open').click();
    await node('inspect-base').selectOption(base);
    await node('inspect-target').selectOption(target);
    const response = page.waitForResponse(r => r.url() === url + '/api/evidence', { timeout: 90000 });
    await node('inspect-scan').click();
    assert.deepEqual(await (await response).json(), actual.structuredContent);
    await page.getByText(/目录用例 0 条/).waitFor();
    await page.getByText('GET /vacancies　修改').waitFor();
    assert.ok(await node('inspect-dialog').evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.getByRole('button', { name: '带入页面回归' }).click();
    await page.waitForFunction(() => document.getElementById('page-file').value === 'tickets.html');
    assert.equal(await node('page-base').inputValue(), base);
    assert.equal(await node('page-target').inputValue(), target);
    assert.ok(await node('page-rules').isHidden());
    console.log('Verified MCP and workbench parity, mobile layout and explicit handoff without loading the page.');
  }
} finally {
  await browser?.close();
  await client.close();
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
