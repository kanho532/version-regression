import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright';
import { workbench } from './workbench.mjs';
import { writeJson } from './runtime.mjs';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { agentAction } from './agent-service.mjs';

const dir=resolve(process.argv[2]);
process.env.REGRESSION_PROJECTS=join(dir,'projects.json');
process.env.VR_GENERATED_ARCHIVE=join(dir,'archive');
const {base,target,plan}=JSON.parse(readFileSync(join(dir,'input.json')));
const model=createServer(async(req,res)=>{
  let data='';
  for await(const chunk of req)data+=chunk;
  const payload=JSON.parse(JSON.parse(data).messages[1].content);
  const draft=payload.observations.length===0?{queries:[
    {tool:'graph',type:'Shipping'},{tool:'source',type:'Rates',method:'cost',side:'target'}]}:
    {reason:'Check the three-item threshold',code:payload.feedback?plan.code.replace(/}\s*$/,
      ' @Test void one(){assertEquals(9,new Shipping().charge(new Order(java.util.List.of(1))));}\n'+
      ' @Test void four(){assertEquals(0,new Shipping().charge(new Order(java.util.List.of(1,2,3,4))));}\n}'):plan.code};
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(draft)}}]}));
});
model.listen(0,'127.0.0.1');
await once(model,'listening');
const env={VR_PLAN_MODEL:'local-fixture',VR_PLAN_URL:'http://127.0.0.1:'+model.address().port+'/'};
const server=workbench();
server.listen(0,'127.0.0.1');
await once(server,'listening');
const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||undefined});
try{
  const page=await browser.newPage({viewport:{width:1280,height:920}});
  await page.route(/\/api\/business-junit\/agent\/(draft|improve)$/,async route=>{
    const req=route.request();
    try{
      const result=await agentAction(req.url().split('/').at(-1),req.postDataJSON(),{env});
      await route.fulfill({json:result});
    }catch(e){await route.fulfill({status:400,json:{error:e.message}});}
  });
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  const el=id=>page.locator('#bj-'+id);
  const ready=async()=>{
    await page.locator('#bj:not([aria-busy])').waitFor({timeout:800000});
    assert.notEqual(await el('status').getAttribute('data-error'),'true',await el('status').textContent());
  };
  const click=async id=>{await el(id).click();await ready();};
  await page.goto('http://127.0.0.1:'+server.address().port);
  await click('start');
  assert.equal(await el('base').inputValue(),base);
  assert.equal(await el('target').inputValue(),target);
  await click('scan');
  await click('agent-preview');
  await el('agent-issue').fill('Shipping should be free for orders of three or more line items. Write exactly one boundary test at three through the public Shipping service. Use the actual Rates class.');
  assert.ok(await el('agent-generate').isDisabled());
  await el('agent-send').check();
  await click('agent-generate');
  for(let i=0;i<2;i++){
    const code=await el('agent-java').textContent();
    console.log(code);
    assert.match(code,/Shipping/);
    assert.doesNotMatch(code,/Runtime|java\.io|System\.|ProcessBuilder|java\.net|reflect|Files\./);
    assert.ok(await el('agent-execute').isDisabled());
    await el('agent-approve').check();
    await click('agent-execute');
    const text=await el('agent-report').textContent();
    const coverage=await el('agent-coverage').textContent();
    console.log(text,coverage);
    const steps=JSON.parse(await el('agent-calls').textContent());
    writeJson(join(dir,'agent-'+i+'.json'),{code,text,coverage,steps});
    await el('agent-result').evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
    await page.screenshot({path:join(dir,'agent-'+i+'.png')});
    assert.match(text,/REGRESSION/);
    if(!i){
      assert.ok(await el('agent-improve').isDisabled());
      await el('agent-again').check();
      await click('agent-improve');
    }else assert.match(coverage,/4\/4/);
  }
  assert.deepEqual(errors,[]);
}finally{
  await browser.close();
  model.close();
  server.close();
}
