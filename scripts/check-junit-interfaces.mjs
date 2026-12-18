import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { root } from './runtime.mjs';
import { workbench } from './workbench.mjs';

const repo = resolve(process.argv[2]);
const { input, planId, runId, analysisId, target } = JSON.parse(readFileSync(join(repo,'verified.json')));
process.env.REGRESSION_PROJECTS = join(repo,'projects.json');
process.env.VR_GENERATED_ARCHIVE = join(repo,'archive');
const mcp = new Client({name:'audit',version:'1'});
const server = workbench();
let browser;
try {
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args:[join(root,'scripts/agent.mjs')],
    env:{REGRESSION_PROJECTS:process.env.REGRESSION_PROJECTS,VR_GENERATED_ARCHIVE:process.env.VR_GENERATED_ARCHIVE,
      JAVA_HOME:process.env.JAVA_HOME,PATH:process.env.PATH} }));
  const check = async (name,args) => {
    const r=await mcp.callTool({name:name+'_business_junit',arguments:args});
    assert.ok(!r.isError, r.content[0].text.slice(0,500));
    return r.structuredContent;
  };
  const info=await check('suggestions',{analysisId});
  assert.ok(info.generated.some(g=>g.planId===planId && g.runId===runId));
  const reviewed=await check('review',{planId});
  const result=await check('result',{runId});
  assert.equal(result.result.codeHash,reviewed.codeHash);
  const next=await check('reuse',{planId,runId,target,analysisId,graphId:info.graphId,confirmRules:true});
  assert.equal(next.focus.graphId,info.graphId);
  assert.equal(next.code,reviewed.code);
  console.log('MCP verified',next.planId);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||undefined});
  const page=await browser.newPage({viewport:{width:390,height:850}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{ if (!r.ok()) console.error(r.status(),r.url()); });
  page.setDefaultTimeout(45000);
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.click('#new');
  await page.waitForFunction(()=>document.querySelector('#project').options.length>0);
  await page.selectOption('#project',input.projectId);
  await page.fill('#base',input.target);
  await page.fill('#target',target);
  await page.fill('#analysis-module',input.spec.module||'');
  await page.click('#compare button.primary');
  await page.click('#bj-from-review');
  await page.waitForSelector('#bj-resume:enabled');
  await page.click('#bj-bind');
  const suggested=JSON.parse(await page.inputValue('#bj-spec'));
  assert.ok(info.methods.some(m=>m.type===suggested.type && m.method===suggested.method));
  await page.click('#bj-resume');
  await page.waitForSelector('#bj-source');
  assert.equal(await page.textContent('#bj-source'),next.code);
  assert.ok(await page.isDisabled('#bj-execute'));
  if (process.argv.includes('--execute')) {
    await page.check('#bj-approved');
    await page.check('#bj-trust');
    await page.click('#bj-authorize');
    await page.waitForSelector('#bj-ticket');
    const {ticket,planId:approved}=JSON.parse(await page.textContent('#bj-ticket'));
    assert.equal(approved,next.planId);
    const replay=await check('authorized',{ticket,planId:approved});
    assert.ok(replay.outcomes.some(o=>o.status==='RECOVERED'));
    const repeated=await mcp.callTool({name:'authorized_business_junit',arguments:{ticket,planId:approved}});
    assert.equal(repeated.isError,true);
    await page.click('#bj-close');
    await page.click('#bj-from-review');
    await page.waitForSelector('#bj-resume:enabled');
    await page.selectOption('#bj-history',approved+'/'+replay.runId);
    await page.click('#bj-restore');
    await page.waitForSelector('#bj-results p');
    await page.check('#bj-approved');
    await page.click('#bj-publish');
    await page.locator('#bj-saved').filter({hasText:info.generated[0].caseId}).waitFor();
    console.log('Single-use workbench approval → MCP execution → workbench enrollment verified');
  }
  assert.ok(await page.evaluate(()=>document.querySelector('#bj').scrollWidth<=document.querySelector('#bj').clientWidth+1));
  assert.deepEqual(errors,[]);
  console.log('Workbench analysis → recommendation → reuse verified');
} finally {
  await mcp.close();
  await browser?.close();
  server.close();
}
