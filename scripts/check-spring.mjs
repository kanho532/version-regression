import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git } from './runtime.mjs';
import { inspectContract } from './contract-profile.mjs';
import { generate, modelInput } from './contract-planner.mjs';
import { freezeContract } from './contract-review.mjs';
import { executeContract } from './contract-runner.mjs';
import { deepseekConfig } from './deepseek-plan.mjs';

const live = process.argv.includes('--allow-remote');
const repo = await mkdtemp(join(tmpdir(), 'spring-source-'));
let broken = true;
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const size = Number(url.searchParams.get('size'));
  res.setHeader('Content-Type', 'application/json');
  if (url.pathname !== '/v1/trips' || !size) return res.writeHead(404).end();
  res.end(JSON.stringify({ available: broken && size === 12 ? -1 : 15 }));
});
try {
  const dir = join(repo, 'service', 'src', 'main', 'java', 'demo');
  await mkdir(dir, { recursive: true });
  const source = join(dir, 'Trips.java');
  await writeFile(source, `package demo;
import org.springframework.web.bind.annotation.*;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Max;
@RestController
@RequestMapping(path = "/v1")
class Trips {
    // PRIVATE: @GetMapping("/comment")
    @GetMapping("trips")
    public Object lookup(@RequestParam(name="size") @Min(1) @Max(12) int size,
                         @RequestParam(value="direct", required=false) Boolean direct) {return null;}
    @GetMapping("/notes") public Object notes() {return null;}
    @PostMapping("/save") public void save() {}
    @GetMapping("/{id}") public Object detail() {return null;}
    @GetMapping(CONSTANT) public Object dynamic() {return null;}
    @GetMapping("/dup") public Object one() {return null;}
    @GetMapping("/dup") public Object two() {return null;}
    @GetMapping("/implicit") public Object implicit(@RequestParam int page) {return null;}
}`);
  git(repo, 'init', '-q');
  git(repo, 'add', 'service');
  git(repo, '-c', 'user.email=local@example.invalid', '-c', 'user.name=Test',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'source only');
  await writeFile(source, 'uncommitted and invalid');
  const inspect = rules => inspectContract(repo, 'HEAD', undefined, { module: 'service', rules });
  const discovered = inspect();
  assert.equal(discovered.source, 'SPRING');
  assert.equal(discovered.candidates.length, 4);
  assert.equal(discovered.operations.length, 0);
  assert.equal(discovered.candidates[0].line, 9);
  assert.equal(discovered.candidates[0].query[1].required, false);
  assert.equal(discovered.skipped.length, 8);
  assert.ok(discovered.skipped.some(s => s.reason.includes('路径模板')));
  assert.ok(discovered.skipped.some(s => s.reason.includes('多个控制器')));
  const rules = join(repo, 'verified.json');
  const response = { type: 'object', required: ['available'], properties: { available: { type: 'integer', minimum: 0 } } };
  const publish = id => writeFile(rules, JSON.stringify({ rules: [{ id, path: '/v1/trips', response }] }));
  await publish('TRIP-02');
  const profile = inspect(rules);
  assert.equal(profile.operations.length, 1);
  const op = profile.operations[0];
  assert.deepEqual(op.query[0], { name: 'size', required: true, type: 'integer', minimum: 1, maximum: 12 });
  assert.equal(op.evidence.controller, 'demo.Trips');
  assert.doesNotMatch(JSON.stringify(modelInput(profile)), /PRIVATE|Trips|TRIP-02|\.java/);
  const generated = live ? await generate(profile, { env: deepseekConfig({ approved: true }), allowRemote: true })
    : { version: 1, model: 'synthetic', profile, plan: {
      objective: '查询团体余票', cases: [2, 12].map((size, i) => ({
        id: 'TC-' + i, operation: 0, title: '查询人数 ' + size, risk: '团体票余量', priority: 'P1',
        kind: i ? 'boundary' : 'normal', input: { size }
      }))
    } };
  const snapshot = freezeContract(generated);
  assert.equal(snapshot.manifest[0].oracle.source, 'TRIP-02');
  assert.equal(snapshot.manifest[0].requirement.line, 9);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const execute = p => executeContract(snapshot, p, server.address().port);
  const first = await execute(profile);
  broken = false;
  const fixed = await execute(profile);
  const rows = first.rows.map((row, i) => ({
    size: snapshot.plan.cases[i].input.size, before: row.status, after: fixed.rows[i].status
  }));
  console.log(JSON.stringify({ model: snapshot.model, usage: snapshot.usage, rows }));
  assert.ok(rows.some(r => r.size === 12 && r.before === 'FAIL'));
  assert.ok(rows.every(r => r.after === 'PASS' && (r.size === 12 || r.before === 'PASS')));
  await publish('TRIP-03');
  await assert.rejects(execute(inspect(rules)), /重新生成计划/);
  console.log('Verified committed Spring mappings, missing or ambiguous evidence, independent oracle and stale rule refusal.');
} finally {
  if (server.listening) server.close();
  await rm(repo, { recursive: true, force: true });
}
