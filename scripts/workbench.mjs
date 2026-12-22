import { businessWorker } from './business-junit-service.mjs';
import { agentWorker } from './agent-service.mjs';
import { reuseHttp, previewHttp, draftHttp, reviewHttp, readHttpSources, reviseHttp, authorizeHttp, executeHttp } from './http-service.mjs';
import { projectEvidence } from './project-evidence.mjs';
import { studyReport } from './study-report.mjs';
import { previewPage, draftPage, supplementPage, executePage, reusePage } from './page-service.mjs';
import { aiArchive } from './ai-archive.mjs';
import { listModelLogs, readModelLog } from './model-log.mjs';
import { testCode } from './test-code.mjs';
import { browserReplay } from './browser-replay.mjs';
import { portablePresentation } from './portable.mjs';
import { integrationBenchmarks } from './integration-benchmarks.mjs';
import { readReplay } from './verified-replay.mjs';
import { renderBrowserReport, renderIntegrationReport, renderReplayReport, renderComparison, renderReport } from './report.mjs';
import { measuredTiming, timingBatches } from './timing-reader.mjs';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './runtime.mjs';
import { history } from './history.mjs';
import { repeatResults, comparisonEvidence, compareRuns, explainRun, explainSchedule } from './queries.mjs';
import { z } from 'zod';
import { listModules, classOrder, importTests, catalogTests, junitDiff, discoverTests, analyzeVersions, draftPlan, projects, revisions, sourceDiff, projectCatalog, reviseCase } from './analysis-service.mjs';
import { PlanStore } from './plans.mjs';
import { runPlan, executionOptions } from './execution-service.mjs';
import { importDocuments, importIsolatedDocuments } from './surefire.mjs';
import { prepareSchedule, saveSchedule } from './baseline-order.mjs';

import { experiments, comparison } from './experiment-reader.mjs';

const plans = new PlanStore();
const revision = z.string().trim().min(1).max(256);
const planId = z.string().regex(/^[a-f0-9]{64}$/);

async function post(path, request) {
  let body = '';
  request.setEncoding('utf8');
  for await (const chunk of request) {
    body += chunk;
    if (body.length > (['/api/surefire', '/api/schedule', '/api/isolated'].includes(path) ? 12000000 : 100000)) throw new Error('请求过大');
  }
  const input = JSON.parse(body);
  if(path.startsWith('/api/business-junit/agent/'))return agentWorker(path.slice('/api/business-junit/agent/'.length),input);
  if (path.startsWith('/api/business-junit/')) return businessWorker(path.slice('/api/business-junit/'.length), input);
  if (path === '/api/http/preview') return previewHttp(input);
  if (path === '/api/http/draft') return draftHttp(input);
  if (path === '/api/http/reuse') return reuseHttp(input);
  if (path === '/api/http/review') return reviewHttp(input);
  if (path === '/api/http/sources') return readHttpSources(input);
  if (path === '/api/http/revise') return reviseHttp(input);
  if (path === '/api/http/authorize') return authorizeHttp(input);
  if (path === '/api/http/execute') return executeHttp(input);
  if (path === '/api/evidence') return projectEvidence(input);
  if (path === '/api/page/preview') return previewPage(input);
  if (path === '/api/page/draft') return draftPage(input);
  if (path === '/api/page/supplement') return supplementPage(input);
  if (path === '/api/page/reuse') return reusePage(input);
  if (path === '/api/page/execute') return executePage(input);
  if (path === '/api/schedule' || path === '/api/isolated') {
    const xml = z.string().min(1).base64();
    const common = {
      planId, sha: z.string().regex(/^[a-f0-9]{40}$/),
      pairs: z.array(z.object({ caseId: revision, revision: z.number().int().positive(),
        test: revision, junit: xml, jacoco: xml }).strict()).min(1).max(100)
    };
    const data = z.object(path === '/api/isolated' ? {
      ...common, executionId: revision, preview: z.boolean()
    } : {
      ...common, strategy: z.enum(['TOTAL', 'ADDITIONAL']).optional(), token: planId.optional()
    }).strict().parse(input);
    let size = 0;
    const decode = value => {
      const bytes = Buffer.from(value, 'base64');
      size += bytes.length;
      if (size > 8388608) throw Error('报告总大小超过 8 MiB');
      return bytes;
    };
    if (path === '/api/isolated') {
      return importIsolatedDocuments(data, decode, { store: plans });
    }
    const prepared = prepareSchedule(plans, data.planId, data, decode);
    if (!data.strategy) return { ...prepared.ranking, token: prepared.token, baseSha: data.sha };
    if (data.token !== prepared.token) throw Error('预览已失效，请重新核对排序');
    const saved = saveSchedule(plans, prepared, data.strategy);
    return { planId: saved.planId };
  }
  if (path === '/api/surefire') {
    const data = z.object({
      planId, sha: z.string().regex(/^[a-f0-9]{40}$/), executionId: revision,
      bindings: z.array(z.tuple([z.string(), z.string()])), preview: z.boolean(),
      documents: z.array(z.string().min(1).base64()).min(1).max(30),
      coverage: z.string().min(1).base64().optional()
    }).strict().parse(input);
    const bindings = Object.fromEntries(data.bindings);
    if (Object.keys(bindings).length !== data.bindings.length) throw Error('重复用例编号');
    const documents = data.documents.map(value => Buffer.from(value, 'base64'));
    const coverageBytes = data.coverage ? Buffer.from(data.coverage, 'base64') : undefined;
    if (documents.reduce((n, b) => n + b.length, coverageBytes?.length ?? 0) > 8388608) throw Error('报告总大小超过 8 MiB');
    if (!data.preview && !data.bindings.length) throw Error('请至少绑定一个测试方法');
    return importDocuments({ ...data, bindings, documents, coverageBytes });
  }
  if (path === '/api/catalog-import') return importTests(z.object({
    module: z.string().max(256).optional(), scanId: z.string().regex(/^[a-f0-9]{64}$/),
    projectId: revision, sha: z.string().regex(/^[a-f0-9]{40}$/), token: z.string().length(64),
    tests: z.array(z.string().min(1).max(500)).min(1).max(100)
  }).strict().parse(input));
  if (path === '/api/catalog') return reviseCase(input);
  if (path === '/api/analyze') {
    const options = z.object({ module: z.string().max(256).optional(), projectId: revision, base: revision, target: revision,
      depth: z.number().int().min(0).max(20) }).parse(input);
    const analysis = await analyzeVersions(options);
    return { analysis, draft: draftPlan(analysis) };
  }
  if (path === '/api/confirm' || path === '/api/save-review') {
    const { draftId, adjustments } = z.object({ draftId: planId, adjustments: z.array(z.object({
      caseId: z.string(), selected: z.boolean(), reason: z.string().trim().max(300),
    })) }).parse(input);
    if (path === '/api/save-review') {
      const saved = plans.saveReview(draftId, adjustments);
      return { planId: saved.planId, originalDraftId: saved.originalDraftId };
    }
    const confirmed = plans.confirm(draftId, adjustments);
    return { planId: confirmed.planId, targetSha: confirmed.analysis.targetSha, options: await executionOptions(confirmed) };
  }
  if (path === '/api/execute') {
    return runPlan(z.object({ planId, requestId: z.string().uuid(),
      targetSha: z.string().regex(/^[a-f0-9]{40}$/) }).parse(input));
  }
  throw new Error('未知操作');
}

const reportAssets = new Map([
  ['/', ['present.html', 'text/html']],
  ['/present.js', ['present.js', 'text/javascript']],
  ['/experiment-views.js', ['experiment-views.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
  ['/replay-view.js', ['replay-view.js', 'text/javascript']]
]);
const reportRoutes = new Set(['/api/business-study.html', '/api/replay/browser.html', '/api/replay/browser', '/api/presentation.html', '/api/replay/lang-1852', '/api/integration-benchmarks',
  '/api/replay/lang-1852.html', '/api/integration-benchmarks.html']);

const assets = new Map([
  ['/workspace.css', ['workspace.css', 'text/css']],
  ['/workspace.js', ['workspace.js', 'text/javascript']],
  ['/http-flow.js', ['http-flow.js', 'text/javascript']],
  ['/evidence.js', ['evidence.js', 'text/javascript']],
  ['/page-reuse.js', ['page-reuse.js', 'text/javascript']],
  ['/page-flow.js', ['page-flow.js', 'text/javascript']],
  ['/generated.js', ['generated.js', 'text/javascript']],
  ['/business-junit.js', ['business-junit.js', 'text/javascript']],
  ['/java-agent.js', ['java-agent.js', 'text/javascript']],
  ['/junit-editor.js', ['junit-editor.js', 'text/javascript']],
  ['/junit-view.js', ['junit-view.js', 'text/javascript']],
  ['/junit-flow.css', ['junit-flow.css', 'text/css']],
  ['/experiment-views.js', ['experiment-views.js', 'text/javascript']],
  ['/replay-view.js', ['replay-view.js', 'text/javascript']],
  ['/integration-diff.js', ['integration-diff.js', 'text/javascript']],
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
  ['/api-log', ['api-log.html', 'text/html']],
  ['/api-log.js', ['api-log.js', 'text/javascript']],
  ['/ai-review', ['ai-review.html', 'text/html']],
  ['/ai-review.js', ['ai-review.js', 'text/javascript']],
]);

export function workbench({ reportsOnly = false } = {}) {
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    const host = '127.0.0.1:' + request.socket.localPort;
    const writing = request.method === 'POST';
    if ((reportsOnly && writing) || request.headers.host !== host || (writing
      ? request.headers.origin !== 'http://' + host || request.headers['content-type'] !== 'application/json'
      : request.method !== 'GET')) {
      response.writeHead(403).end();
      return;
    }
    try {
      const url = new URL(request.url, 'http://' + host);
      if (writing) {
        response.setHeader('Content-Type', 'application/json; charset=utf-8');
        response.end(JSON.stringify(await post(url.pathname, request)));
        return;
      }
      const asset = (reportsOnly ? reportAssets : assets).get(url.pathname);
      if (asset) {
        const content = await readFile(join(root, 'web', asset[0]));
        response.writeHead(200, { 'Content-Type': asset[1] + '; charset=utf-8' }).end(content);
        return;
      }
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      if (reportsOnly && !reportRoutes.has(url.pathname)) {
        response.writeHead(404).end(JSON.stringify({ error: '演示模式仅提供内置实验' }));
        return;
      }
      if (url.pathname === '/api/business-study.html') {
        response.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'none'");
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        response.end(studyReport());
      } else if (url.pathname === '/api/model-logs') {
        response.end(JSON.stringify(listModelLogs(Object.fromEntries(url.searchParams))));
      } else if (url.pathname === '/api/model-log') {
        response.end(JSON.stringify(readModelLog(Object.fromEntries(url.searchParams))));
      } else if (url.pathname === '/api/generated') {
        response.end(JSON.stringify(aiArchive.list(Object.fromEntries(url.searchParams))));
      } else if (url.pathname === '/api/generated/detail') {
        response.end(JSON.stringify(aiArchive.detail(Object.fromEntries(url.searchParams))));
      } else if (url.pathname === '/api/generated/test-code') {
        const source = testCode(Object.fromEntries(url.searchParams));
        response.setHeader('Content-Type', 'text/plain; charset=utf-8');
        response.setHeader('Content-Disposition', 'attachment; filename="regression.test.mjs"');
        response.end(source);
      } else if (url.pathname === '/api/generated/trace') {
        response.end(JSON.stringify(aiArchive.trace(Object.fromEntries(url.searchParams))));
      } else if (url.pathname === '/api/generated/image') {
        const bytes = aiArchive.image(Object.fromEntries(url.searchParams));
        response.setHeader('Content-Type', 'image/png');
        response.end(bytes);
      } else if (url.pathname === '/api/plans') {
        const filters = z.object({
          search: z.string().max(256).optional(), status: z.enum(['', 'DRAFT', 'CONFIRMED']).optional(),
          offset: z.coerce.number().int().nonnegative().optional(), limit: z.coerce.number().int().min(1).max(100).optional()
        }).parse(Object.fromEntries(url.searchParams));
        response.end(JSON.stringify(plans.list(filters)));
      } else if (url.pathname === '/api/junit-diff') {
        const args = z.object({ planId, test: z.string().min(1).max(500),
          dependency: z.string().regex(/^\d+$/).transform(Number).optional()
        }).strict().parse(Object.fromEntries(url.searchParams));
        response.end(JSON.stringify(await junitDiff(args)));
      } else if (url.pathname === '/api/junit') {
        response.end(JSON.stringify(await discoverTests({ planId: planId.parse(url.searchParams.get('planId')) })));
      } else if (url.pathname === '/api/plan') {
        const plan = plans.read(planId.parse(url.searchParams.get('planId')));
        const { baseSha, targetSha, projectId, catalogVersion, analysisId, files, changes, serviceChanges, resourceChanges, unboundTypes, diagnostics } = plan.analysis;
        response.end(JSON.stringify({ planId: plan.planId, status: plan.status, items: plan.items, targetSha, schedule: plan.schedule,
          analysis: { module: plan.analysis.module, baseSha, targetSha, projectId, catalogVersion, analysisId, files, changes, serviceChanges, resourceChanges, unboundTypes, diagnostics },
          options: plan.status === 'CONFIRMED' ? await executionOptions(plan) : undefined }));
      } else if (url.pathname === '/api/catalog-tests' || url.pathname === '/api/class-order') {
        const args = z.object({ projectId: revision, sha: z.string().regex(/^[a-f0-9]{40}$/),
          module: z.string().max(256).optional() })
          .strict().parse(Object.fromEntries(url.searchParams));
        response.end(JSON.stringify(await (url.pathname === '/api/class-order' ? classOrder : catalogTests)(args)));
      } else if (url.pathname === '/api/catalog') {
        response.end(JSON.stringify(await projectCatalog(url.searchParams.get('projectId'))));
      } else if (url.pathname === '/api/timing') {
        const id = url.searchParams.get('id');
        response.end(JSON.stringify(id === null ? await timingBatches() : await measuredTiming(id)));
      } else if (url.pathname === '/api/presentation.html') {
        const html = portablePresentation();
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        response.setHeader('Content-Disposition', 'attachment; filename="version-regression.html"');
        response.end(html);
      } else if (url.pathname === '/api/integration-benchmarks.html') {
        const html = renderIntegrationReport();
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        response.setHeader('Content-Disposition', 'attachment; filename="integration-order.html"');
        response.end(html);
      } else if (url.pathname === '/api/integration-benchmarks') {
        response.end(JSON.stringify(integrationBenchmarks()));
      } else if (url.pathname === '/api/replay/lang-1852.html') {
        const html = renderReplayReport();
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        response.setHeader('Content-Disposition', 'attachment; filename="LANG-1852.html"');
        response.end(html);
      } else if (url.pathname === '/api/replay/browser.html') {
        const html = renderBrowserReport();
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        response.setHeader('Content-Disposition', 'attachment; filename="checkout.html"');
        response.end(html);
      } else if (url.pathname === '/api/replay/browser') {
        response.end(JSON.stringify(browserReplay()));
      } else if (url.pathname === '/api/replay/lang-1852') {
        response.end(JSON.stringify(readReplay()));
      } else if (url.pathname === '/api/experiments') {
        const id = url.searchParams.get('id');
        response.end(JSON.stringify(id === null ? await experiments() : await comparison(id)));
      } else if (url.pathname === '/api/projects') {
        response.end(JSON.stringify((await projects()).map(project => project.id)));
      } else if (url.pathname === '/api/modules') {
        const args = z.object({ projectId: revision, revision, base: revision.optional() }).strict().parse(Object.fromEntries(url.searchParams));
        response.end(JSON.stringify(await listModules(args)));
      } else if (url.pathname === '/api/revisions') {
        response.end(JSON.stringify(await revisions(url.searchParams.get('projectId'))));
      } else if (url.pathname === '/api/diff') {
        const id = planId.parse(url.searchParams.get('analysisId'));
        const index = z.string().regex(/^\d+$/).parse(url.searchParams.get('index'));
        response.end(JSON.stringify(await sourceDiff(id, Number(index))));
      } else if (url.pathname === '/api/runs') {
        const { reports, warnings } = history();
        const runs = reports.map(({ runId, recordedAt, sha, role, status, counts, scope, dataset }) =>
          ({ runId, recordedAt, sha, role, status, counts, scope, dataset }));
        response.end(JSON.stringify({ runs, warnings }));
      } else if (url.pathname === '/api/comparison-report') {
        const pair = comparisonEvidence({ baseRun: url.searchParams.get('baseRun'), targetRun: url.searchParams.get('targetRun') });
        const html = renderComparison(pair);
        response.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': 'attachment; filename="comparison-' + pair.target.planId.slice(0, 12) + '.html"'
        }).end(html);
      } else if (url.pathname === '/api/repeats') {
        response.end(JSON.stringify(repeatResults({ runId: url.searchParams.get('runId') })));
      } else if (url.pathname === '/api/compare-runs') {
        response.end(JSON.stringify(compareRuns({ baseRun: url.searchParams.get('baseRun'),
          targetRun: url.searchParams.get('targetRun') })));
      } else if (url.pathname === '/api/evidence') {
        const runId = url.searchParams.get('runId');
        const caseId = url.searchParams.get('caseId');
        const kind = url.searchParams.get('kind');
        let file;
        try {
          if (runId && caseId) {
            const report = explainRun({ runId, caseId });
            file = report.cases[0].evidence.find(f => f.kind === kind && f.available);
          }
        } catch {
          // Missing or inconsistent archives cannot supply evidence.
        }
        if (!file) {
          response.writeHead(404).end(JSON.stringify({ error: '证据不可用' }));
          return;
        }
        const image = kind === 'screenshot';
        response.writeHead(200, {
          'Content-Type': image ? 'image/png' : 'application/zip',
          'Content-Disposition': image ? 'inline; filename="failure.png"' : 'attachment; filename="trace.zip"',
          'Content-Length': file.bytes,
          'Cross-Origin-Resource-Policy': 'same-origin',
        });
        await pipeline(createReadStream(file.path), response);
      } else if (url.pathname === '/api/report') {
        const report = explainRun({ runId: url.searchParams.get('runId') });
        const html = renderReport(report);
        response.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': 'attachment; filename="regression-' + report.planId.slice(0, 12) + '.html"'
        }).end(html);
      } else if (url.pathname === '/api/detail') {
        const runId = url.searchParams.get('runId');
        const report = explainRun({ runId });
        if (report.schedule && report.role === 'TARGET') {
          try {
            const { replay, rows } = explainSchedule({ runId, planId: report.planId }, plans, () => report);
            report.scheduleReplay = { ...replay, rows: rows.map(row => ({
              caseId: row.caseId, original: row.originalPosition, scheduled: row.scheduledPosition,
              failed: row.target.status === 'FAIL', newFailure: row.comparison.outcome === 'NEW_FAILURE'
            })) };
          } catch {
            report.scheduleReplay = { unavailable: '无法核对原计划与目标运行，排序回放不可用。' };
          }
        }
        response.end(JSON.stringify(report));
      } else {
        response.writeHead(404).end();
      }
    } catch (error) {
      if (response.headersSent) return response.destroy();
      response.writeHead(400).end(JSON.stringify({ error: error.message }));
    }
  });
  // Long-running Maven and Agent actions can exceed Node's default 5-minute requestTimeout.
  server.requestTimeout = 0;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = workbench();
  server.listen(Number(process.env.PORT || 4173), '127.0.0.1', () => {
    console.log('http://127.0.0.1:' + server.address().port);
  });
}
