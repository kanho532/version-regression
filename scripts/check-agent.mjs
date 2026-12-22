import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { root } from './runtime.mjs';

const client = new Client({ name: 'regression-contract-test', version: '1.0.0' });
const transport = new StdioClientTransport({ command: process.execPath, args: [join(root, 'scripts', 'agent.mjs')] });
await client.connect(transport);
try {
  const { tools } = await client.listTools();
  for (const name of ['preview_page_pair', 'inspect_browser_replay', 'inspect_integration_benchmark', 'inspect_repair_replay', 'measured_timing', 'explain_schedule', 'list_plans', 'list_runs', 'repeat_results', 'get_impact', 'explain_run', 'list_experiments', 'compare_strategies', 'execution_options']) {
    assert.ok(tools.some(tool => tool.name === name && tool.annotations.readOnlyHint));
  }
  const checkout = args => client.callTool({ name: 'inspect_browser_replay', arguments: args });
  const evidence = (await checkout({})).structuredContent;
  assert.equal(evidence.source, 'REFERENCE');
  assert.equal(evidence.injectedDefect, true);
  const [round, normal] = evidence.cases;
  assert.deepEqual(round.stages.map(s => [s.label, s.transition, s.deltaCents]), [
    ['baseline', 'BASELINE', 0], ['defect-first', 'NEW_FAILURE', 1],
    ['defect-repeat', 'STILL_FAILING', 1], ['fixed', 'FIXED', 0]
  ]);
  assert.equal(round.stages[1].assertions[0].actual, '0.10');
  assert.equal(round.stages[1].path.at(-1), 'demo.order.DiscountPolicy');
  assert.ok(normal.stages.every(s => s.status === 'PASS' && !s.path));
  assert.deepEqual((await checkout({ caseId: 'TC-NORMAL' })).structuredContent.cases, [normal]);
  assert.equal((await checkout({ caseId: 'TC-STOCK' })).isError, true);
  console.log('Verified injected checkout regression and repair over MCP.');
  const benchmark = args => client.callTool({ name: 'inspect_integration_benchmark', arguments: args });
  const projects = (await benchmark({})).structuredContent.projects;
  assert.deepEqual(projects.map(p => [p.cost, p.cycleCount, p.gap]), [[115, 115, 0], [32, 32, 0]]);
  const ring = (await benchmark({ project: 'gson', cycle: 32 })).structuredContent.projects[0];
  assert.equal(ring.edges.length, 2);
  assert.equal(ring.edges.reduce((sum, edge) => sum + edge.cost, 0), 1);
  assert.deepEqual(ring.edges[0].from, ring.edges[1].to);
  assert.equal((await benchmark({ project: 'gson', cycle: 33 })).isError, true);
  assert.equal((await benchmark({ cycle: 1 })).isError, true);
  console.log('Verified benchmark summaries and one-based cycle lookup over MCP.');
  const inspect = args => client.callTool({ name: 'inspect_repair_replay', arguments: args });
  const replay = (await inspect({})).structuredContent;
  assert.equal(replay.source, 'REFERENCE');
  assert.equal(replay.total, 45);
  assert.deepEqual(replay.matrix.flatMap(p => p.runs.map(r => [r.started, r.failed])),
    [[39, 0], [39, 0], [45, 6], [45, 0]]);
  assert.equal(replay.rows.length, 6);
  assert.ok(replay.rows.every(m => m.failed && m.selected && m.added));
  assert.equal(replay.metrics.find(m => m.strategy === 'dual3').reduction, 0.6);
  const old = (await inspect({ cohort: 'old', strategy: 'file', filter: 'excluded' })).structuredContent;
  assert.equal(old.total, 39);
  assert.deepEqual(old.matrix, replay.matrix);
  assert.equal(old.rows.length, 27);
  assert.ok(old.metrics.every(m => m.recall === null));
  const all = (await inspect({ cohort: 'old', strategy: 'full', filter: 'excluded' })).structuredContent;
  assert.equal(all.rows.length, 0);
  assert.deepEqual(all.metrics, old.metrics);
  const added = (await inspect({ cohort: 'added', filter: 'selected' })).structuredContent;
  assert.ok(added.metrics.every(m => m.precision === 1 && m.recall === 1 && m.reduction === 0));
  assert.equal((await inspect({ cohort: 'invalid' })).isError, true);
  console.log('Verified reference replay evidence, filters and undefined recall over MCP.');
  const timing = args => client.callTool({ name: 'measured_timing', arguments: args });
  assert.equal((await timing({ id: '../plans' })).isError, true);
  if (process.argv[2]?.startsWith('order-')) {
    const id = process.argv[2];
    assert.ok((await timing({})).structuredContent.batches.some(b => b.id === id));
    const result = (await timing({ id })).structuredContent;
    assert.equal(result.rounds.length, 2);
    for (const row of result.rounds) {
      assert.equal(row.original.firstFailure, 2);
      assert.equal(row.scheduled.firstFailure, 1);
      assert.equal(row.firstDeltaMs, row.scheduledFirstMs - row.originalFirstMs);
      assert.equal(row.totalDeltaMs, row.scheduledTotalMs - row.originalTotalMs);
    }
    console.log('Verified measured timing through MCP.');
  }
  const plans = await client.callTool({ name: 'list_plans', arguments: { status: 'CONFIRMED', limit: 1 } });
  assert.ok(plans.structuredContent.plans.length <= 1);
  for (const plan of plans.structuredContent.plans) {
    assert.equal(plan.status, 'CONFIRMED');
    const found = await client.callTool({ name: 'list_plans', arguments: { search: plan.planId } });
    assert.equal(found.structuredContent.total, 1);
  }
  const list = await client.callTool({ name: 'list_experiments', arguments: { limit: 100 } });
  const compare = args => client.callTool({ name: 'compare_strategies', arguments: args });
  assert.equal((await compare({ id: '../plans' })).isError, true);
  const batches = list.structuredContent.batches;
  for (const kind of ['JUNIT', 'LABELED', 'DISPATCH', 'LANG']) {
    const batch = batches.find(b => b.kind === kind);
    if (!batch) continue;
    const { id } = batch;
    const all = (await compare({ id })).structuredContent;
    assert.equal(all.basis, kind === 'LANG' ? 'FIXES' : kind === 'LABELED' ? 'LABELED' : 'NEW_FAILURES');
    if (kind === 'LANG') {
      assert.equal(all.total, 3);
      assert.deepEqual(all.upstream.runs.map(r => r.failed), [3, 0]);
      assert.equal(all.upstream.runs[0].testSetHash, all.upstream.runs[1].testSetHash);
      const repaired = (await compare({ id, sample: 2, caseId: 'skip' })).structuredContent;
      assert.deepEqual(repaired.observations, [{ id: 'skip', expected: '5', before: 'ArithmeticException', after: '5' }]);
      assert.deepEqual(repaired.relevant, ['skip']);
    }
    if (kind === 'DISPATCH') {
      const removed = (await compare({ id, sample: 2, caseId: 'Checkout' })).structuredContent;
      assert.deepEqual(removed.observations, [{ id: 'Checkout', expected: 90, before: 90, after: 100 }]);
      assert.deepEqual(removed.paths.map(p => p.side), ['BASE']);
      assert.equal(removed.paths[0].edges[0].kind, 'INTERFACE_DISPATCH');
      assert.equal(removed.rows.find(r => r.strategy === 'target3').missed, true);
      assert.equal(removed.rows.find(r => r.strategy === 'dual3').missed, false);
      if (all.total >= 3) {
        const config = (await compare({ id, sample: 3 })).structuredContent;
        assert.deepEqual(config.serviceChanges[0].after, ['shop.DefaultRate', 'shop.Promo']);
        assert.deepEqual(config.relevant, ['Checkout', 'ReferenceClient']);
      }
    }
    const caseId = all.relevant[0] ?? all.rows.find(r => r.strategy === 'full').selected[0];
    const single = (await compare({ id, caseId })).structuredContent;
    assert.equal(single.rows.length, 7);
    for (const [i, row] of single.rows.entries()) {
      assert.equal(row.missed, all.rows[i].missed.includes(caseId));
      assert.equal(row.recall, all.rows[i].recall);
    }
    assert.equal((await compare({ id, sample: all.total + 1 })).isError, true);
    if (kind === 'JUNIT') {
      const detail = await client.callTool({ name: 'explain_run', arguments: { runId: all.targetRun, caseId } });
      assert.equal(detail.structuredContent.sha, all.targetSha);
      if (all.relevant.includes(caseId)) assert.equal(detail.structuredContent.cases[0].status, 'FAIL');
    }
    console.log('Verified strategy queries for', kind, id);
  }
  const result = await client.callTool({ name: 'list_runs', arguments: { limit: 1 } });
  assert.ok(result.structuredContent.runs.length <= 1);
  const invalid = await client.callTool({ name: 'get_impact', arguments: { planId: '../x' } });
  assert.equal(invalid.isError, true);
  if (process.argv[2]?.startsWith('surefire-')) {
    const run = await client.callTool({ name: 'explain_run', arguments: { runId: process.argv[2] } });
    if (run.structuredContent.schedule) {
      const { planId, schedule } = run.structuredContent;
      const inspect = args => client.callTool({ name: 'explain_schedule', arguments: { planId, ...args } });
      const plans = await client.callTool({ name: 'list_plans', arguments: { search: planId } });
      assert.equal(plans.structuredContent.plans[0].strategy, schedule.strategy);
      const preview = (await inspect({})).structuredContent;
      assert.equal(preview.replay, undefined);
      assert.equal(preview.rows.length, 3);
      const detail = (await inspect({ runId: process.argv[2], caseId: 'TC-STOCK' })).structuredContent;
      assert.equal(detail.rows.length, 1);
      assert.equal(detail.rows[0].target.coverage.hit, 0);
      assert.equal(detail.replay.originalFirstFailure, 2);
      assert.equal(detail.replay.scheduledFirstFailure, 1);
      assert.equal(detail.replay.actualOrderVerified, false);
      const recorded = schedule.evidence.every(item => item.status);
      assert.equal(detail.replay.comparable, recorded);
      assert.equal(detail.replay.scheduledFirstNewFailure, recorded ? 1 : null);
      assert.equal(detail.rows[0].comparison.outcome, recorded ? 'STABLE_PASS' : 'UNCOMPARABLE');
      assert.equal((await inspect({ caseId: 'UNKNOWN' })).isError, true);
      assert.equal((await inspect({ planId: schedule.parentPlanId })).isError, true);
      console.log('Verified scheduled target replay through MCP.');
    }
    assert.equal(run.structuredContent.priority.totalLines, 2);
    assert.equal(run.structuredContent.priority.orders.length, 3);
    for (const [caseId, hit] of [['TC-ROUND', 2], ['TC-NORMAL', 2], ['TC-STOCK', 0]]) {
      const detail = await client.callTool({ name: 'explain_run', arguments: { runId: process.argv[2], caseId } });
      assert.equal(detail.structuredContent.cases[0].coverage.hit, hit);
      assert.equal(detail.structuredContent.coverage, undefined);
      assert.equal(detail.structuredContent.priority, undefined);
    }
  } else if (process.argv[2] && !process.argv[2].startsWith('order-')) {
    const runId = process.argv[2];
    if (runId.endsWith('/defect-first')) {
      const repeats = await client.callTool({ name: 'repeat_results', arguments: { runId, caseId: 'TC-ROUND' } });
      assert.equal(repeats.structuredContent.cases.length, 1);
      assert.equal(repeats.structuredContent.cases[0].pattern, 'ALL_FAIL');
      assert.ok(repeats.structuredContent.cases[0].fail >= 2);
      const group = runId.split('/')[0];
      for (const [a, b, category] of [['baseline', 'defect-first', 'NEW_FAILURE'],
        ['defect-first', 'defect-repeat', 'PERSISTENT_FAILURE'], ['defect-repeat', 'fixed', 'FIXED']]) {
        const comparison = await client.callTool({ name: 'compare_runs',
          arguments: { baseRun: group + '/' + a, targetRun: group + '/' + b } });
        assert.equal(comparison.structuredContent.counts[category], 1);
        assert.equal(comparison.structuredContent.counts.UNCOMPARABLE, 1);
      }
    }
    const detail = await client.callTool({ name: 'explain_run', arguments: { runId, caseId: 'TC-ROUND' } });
    const { planId, cases } = detail.structuredContent;
    if (cases[0].stacks.length) {
      assert.deepEqual(cases[0].observedPaths.map(r => r.side), ['TARGET']);
      assert.equal(cases[0].stacks[0].at(-1).signature, 'total(BigDecimal, int)');
    }
    const options = await client.callTool({ name: 'execution_options', arguments: { planId } });
    assert.deepEqual(options.structuredContent.unsupported, []);
    assert.equal(options.structuredContent.canRun, options.structuredContent.registered);
    assert.equal(cases[0].status, 'FAIL');
    assert.deepEqual(cases[0].assertions.map(a => [a.expected, a.actual]), [['0.09', '0.10'], [9, 10]]);
    assert.equal(cases[0].evidence.filter(item => item.available).length, 2);
    const impact = await client.callTool({ name: 'get_impact', arguments: { planId, caseId: 'TC-ROUND' } });
    assert.ok(impact.structuredContent.items[0].reasons.some(reason => reason.distance === 2));
    const discount = impact.structuredContent.changes.find(c => c.type === 'demo.order.DiscountPolicy');
    if (cases[0].methodPaths) {
      assert.deepEqual(cases[0].methodPaths, impact.structuredContent.items[0].methodPaths);
      assert.deepEqual(cases[0].methodPaths.filter(p => p.calls.length === 2).map(p => p.side), ['BASE', 'TARGET']);
    }
    if (discount?.methods) {
      assert.equal(discount.methods[0].signature, 'total(BigDecimal, int)');
      assert.equal(discount.methods[0].after.startLine, 7);
      assert.deepEqual(detail.structuredContent.methodChanges, [{ type: discount.type, methods: discount.methods }]);
    }
    const stock = await client.callTool({ name: 'explain_run', arguments: { runId, caseId: 'TC-STOCK' } });
    assert.equal(stock.structuredContent.cases[0].status, stock.structuredContent.cases[0].selected ? 'PASS' : 'NOT_SELECTED');
    assert.deepEqual(stock.structuredContent.methodChanges, []);
    console.log('Verified archived checkout evidence and selection reasons.');
  }
  const agentList = await client.callTool({ name: 'list_java_agent_plans', arguments: {} });
  assert.ok(Array.isArray(agentList.structuredContent.plans));
  assert.ok(Array.isArray(agentList.structuredContent.warnings));
  assert.equal(typeof agentList.structuredContent.total, 'number');
  console.log('MCP stdio contract passed.');
} finally {
  await client.close();
}
