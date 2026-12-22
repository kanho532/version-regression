import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { git, root, writeJson } from './runtime.mjs';
import { workbench } from './workbench.mjs';

const live=process.argv.includes('--allow-remote');
mkdirSync(join(root,'.local'),{recursive:true});
const dir=mkdtempSync(join(root,'.local','junit-ui-'));
console.log('Workbench evidence',dir);
process.env.REGRESSION_PROJECTS=join(dir,'projects.json');
process.env.VR_GENERATED_ARCHIVE=join(dir,'archive');
const projectId='dispatch';
writeJson(process.env.REGRESSION_PROJECTS,[{id:projectId,repo:dir,catalog:'fixtures/empty-catalog.json'}]);
git(dir,'init','-q');
const main=join(dir,'dispatch/src/main/java/parcels');
mkdirSync(main,{recursive:true});
const test=join(dir,'dispatch/src/test/java/parcels');
mkdirSync(test,{recursive:true});
const source=(name,body)=>writeFileSync(join(main,name+'.java'),'package parcels;\n'+body);
source('Capacity','public interface Capacity { int free(int units); }');
source('Count','public class Count { private final int n; private Count(int x){n=x;} public static Count of(int x){return new Count(x);} public int units(){return n;} }');
source('Batch','public record Batch(Count items) {}');
source('Outcome','public record Outcome(boolean accepted) {}');
writeFileSync(join(test,'ExistingTest.java'),'package parcels; import org.junit.jupiter.api.Test; public class ExistingTest { @Test public void labels(){ Dispatch d = new Dispatch(v -> v); d.label(); } }');
function commit(defect) {
  source('Dispatch',[
    '@org.springframework.stereotype.Service public class Dispatch {',
    '  private final Capacity depot;',
    '  public Dispatch(Capacity depot){this.depot=depot;}',
    '  public String label(){return "local";}',
    '  public Outcome accept(Batch b){',
    '    int n = depot.free(b.items().units());',
    defect?'    if (n < 0) return new Outcome(false);':'',
    '    return new Outcome(n '+(defect?'>':'>=')+' 5);',
    '  }','}'].join('\n'));
  git(dir,'add','dispatch');
  git(dir,'-c','user.name=Developer','-c','user.email=dev@example.invalid','-c','commit.gpgsign=false','commit','-qm',defect?'Adjust dispatch':'Standard dispatch');
  return git(dir,'rev-parse','HEAD').trim();
}
const base=commit(false), target=commit(true), fixed=commit(false);
const server=workbench();
server.listen(0,'127.0.0.1');
await once(server,'listening');
const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||undefined});
const page=await browser.newPage({viewport:{width:1340,height:920}});
const errors=[];
const calls=[];
page.on('pageerror',error=>{errors.push(error.message);console.error(error.message);});
page.on('request',r=>{if(r.url().includes('/api/business-junit/'))calls.push(r.url().split('/').at(-1));});
page.setDefaultTimeout(45000);
const el=id=>page.locator('#bj-'+id);
const field=label=>el('form').getByLabel(label,{exact:true});
const button=name=>el('form').getByRole('button',{name,exact:true});
const screenshot=name=>page.screenshot({path:join(dir,name+'.png')});
const ready=async(timeout=60000,allowError=false)=>{
  await page.waitForSelector('#bj:not([aria-busy])',{timeout});
  if(!allowError)assert.notEqual(await el('status').getAttribute('data-error'),'true',await el('status').textContent());
};
const click=async(id,timeout,allowError=false)=>{await el(id).click();await ready(timeout,allowError);};
const choose=async(id,value)=>{await el(id).selectOption(value);await ready();};
async function checkLayout(){
  assert.ok(await page.evaluate(()=>{
    const dialog=document.querySelector('#bj');
    return dialog.scrollWidth<=dialog.clientWidth+1&&document.body.scrollWidth<=window.innerWidth+1;
  }),'mobile overflow');
}
try {
  await page.goto('http://127.0.0.1:'+server.address().port+'/ai-review');
  await page.waitForSelector('#ar-module option[value="dispatch"]',{state:'attached'});
  assert.equal(await page.locator('#ar-module').inputValue(),'dispatch');
  assert.match(await page.locator('#ar-hint').textContent(),/1 个包含生产源码变更/);
  await page.goto('http://127.0.0.1:'+server.address().port);
  await click('start');
  await el('advanced').locator('summary').click();
  await click('import',10000,true);
  assert.match(await el('status').textContent(),/先粘贴/);
  await choose('base',base);
  await choose('target',target);
  assert.equal(await el('module').inputValue(),'dispatch');
  await click('scan');
  assert.match(await el('changes').textContent(),/accept\(Batch\)/);
  assert.match(await el('related').textContent(),/ExistingTest#labels/);
  await screenshot('impact');
  await click('bind');
  assert.equal(await el('spec').isVisible(),false);
  assert.equal(await field('Mock 接口').inputValue(),'parcels.Capacity');
  assert.equal(await field('读取方法').inputValue(),'accepted');
  assert.deepEqual(await field('对象完整类名').evaluateAll(nodes=>nodes.map(n=>n.value)),['parcels.Batch','parcels.Count']);
  await button('添加字段').click();
  await field('字段名').fill('units');
  await field('最小值').fill('4');
  await field('最大值').fill('6');
  await button('添加构造参数 · Count').click();
  await field('对应属性（可选）').last().fill('units');
  await button('添加模拟行为').click();
  await field('模拟方法').fill('free');
  await button('添加方法参数').click();
  await field('预期规则').selectOption('compare',{timeout:6000});
  await field('判断字段').selectOption('units');
  await field('比较值').fill('5');
  await field('生成条数（1–12）').fill('3');
  await field('字段名').fill('');
  await field('字段名').fill('units');
  assert.equal(await field('绑定字段').inputValue(),'units');
  assert.equal(await field('返回字段').inputValue(),'units');
  assert.equal(await field('判断字段').inputValue(),'units');
  await field('测试主题').fill('包裹数量的受理边界');
  await click('preview',60000,true);
  assert.equal(await el('status').getAttribute('data-error'),'true');
  assert.equal(await el('compose').isVisible(),false);
  await field('预期依据').fill('按配送约定，数量至少五件才受理');
  await field('生成条数（1–12）').fill('4');
  await click('preview',10000,true);
  assert.match(await el('status').textContent(),/只有 3 种输入组合/);
  await field('生成条数（1–12）').fill('3');
  await screenshot('editor');
  await el('author').check();
  assert.equal(await el('context').inputValue(),'8192');
  if(process.argv.includes('--author-live')) {
    assert.ok(live,'--author-live requires --allow-remote');
    await field('生成条数（1–12）').fill('1');
    await click('preview');
    const source=JSON.parse(await el('payload').textContent());
    assert.equal(source.task,'AUTHOR');
    assert.equal(source.java.mode,'SPRING');
    assert.ok(!source.expected&&!source.requirement);
    await el('consent').check();
    await el('code-consent').check();
    await click('draft',150000);
    const execute=async()=>{
      assert.match(await el('source').textContent(),/Mockito.when/);
      assert.match(await el('source').textContent(),/subject.accept/);
      await el('fix').check();
      await click('check',320000);
      assert.ok(!await el('approved').isChecked());
      await el('approved').check();
      await el('trust').check();
      await click('execute',240000);
      assert.ok(await el('iteration').isVisible());
      console.log(await el('progress').textContent(),await el('gaps').textContent());
    };
    await execute();
    assert.ok(await el('extend').isDisabled());
    await el('send-gaps').check();
    await click('extend',160000);
    assert.ok(!await el('approved').isChecked()&&await el('output').isHidden());
    await execute();
    assert.equal(await el('scenarios').locator('.bj-scenario').count(),3);
    assert.match(await el('results').textContent(),/REGRESSION/);
    assert.ok(await el('more').isHidden());
    assert.deepEqual(errors,[]);
    await screenshot('measured');
    writeJson(join(dir,'verified-author-ui.json'),{base,target,live,calls});
    console.log('Verified live author workbench');
  } else {
    await checkStandardFlow();
  }
} catch(error) {
  await screenshot('error');
  console.error('Status:',await el('status').textContent(),calls);
  throw error;
} finally {
  await browser.close();
  server.close();
}

async function checkStandardFlow(){
  await click('preview');
  assert.equal(JSON.parse(await el('payload').textContent()).task,'AUTHOR');
  await el('author').uncheck();
  await choose('context','4096');
  await click('preview');
  const enriched=JSON.parse(await el('payload').textContent());
  assert.ok(enriched.context.excerpts.length>=2);
  assert.ok(Buffer.byteLength(JSON.stringify(enriched))<=4096);
  await el('consent').check();
  assert.ok(await el('draft').isDisabled());
  await el('code-consent').check();
  assert.ok(await el('draft').isEnabled());
  await screenshot('context');
  await choose('context','');
  assert.ok(await el('compose').isHidden());
  assert.ok(!await el('code-consent').isChecked());
  await click('preview');
  assert.ok(await el('draft').isDisabled());
  const payload=JSON.parse(await el('payload').textContent());
  assert.deepEqual(payload,{concept:'包裹数量的受理边界',parameters:[{name:'units',type:'int',min:4,max:6}],returns:'boolean',count:3});
  if(live)await el('consent').check();
  else await choose('mode','auto');
  await click('draft',220000);
  assert.equal(await el('consent').isChecked(),false);
  assert.equal(await el('scenarios').locator('.bj-scenario').count(),3);
  assert.match(await el('rule').textContent(),/units >= 5/);
  assert.match(await el('source').textContent(),/Mockito.when/);
  assert.match(await el('source').textContent(),/new parcels.Count\(.+\)/);
  if(live) {
    assert.match(await el('origin').textContent(),/deepseek/i);
    assert.match(await el('rule').textContent(),/可能误解业务边界/);
  }
  await screenshot('review');
  const authorize=async()=>{await el('approved').check();await el('trust').check();};
  await authorize();
  await click('execute',150000);
  assert.match(await el('repair').textContent(),/Count.of/);
  assert.equal(await el('approved').isChecked(),false);
  assert.equal(await el('trust').isChecked(),false);
  assert.ok(await el('execute').isDisabled());
  assert.ok(!calls.includes('execute'),'a repaired draft must be re-approved');
  await screenshot('repair');
  await authorize();
  await click('execute',180000);
  assert.equal(calls.filter(s=>s==='execute').length,1);
  assert.match(await el('results').textContent(),/REGRESSION/);
  assert.match(await el('results').textContent(),/已命中至少一行/);
  assert.match(await el('results').textContent(),/expected:.*true.*false/);
  assert.match(await el('results').textContent(),/个百分点/);
  assert.match(await el('results').textContent(),/2\/2 · 100.0%.*3\/4 · 75.0%.*-25.0 个百分点/s);
  assert.ok(await el('publish').isDisabled());
  await screenshot('result');
  await page.setViewportSize({width:390,height:850});
  await checkLayout();
  await el('confirm').check();
  await click('publish');
  assert.match(await el('saved').textContent(),/已入库.*JG-/);
  assert.ok(await el('publish').isDisabled());
  await screenshot('enrolled-mobile');
  await choose('base',target);
  assert.ok(await el('review').isHidden()&&await el('output').isHidden());
  await choose('target',fixed);
  await click('scan');
  assert.ok(await el('resume').isEnabled());
  await click('resume');
  assert.match(await el('source').textContent(),/parcels.Count.of/);
  assert.ok(await el('execute').isDisabled());
  await checkLayout();
  await authorize();
  await click('execute',180000);
  assert.match(await el('results').textContent(),/RECOVERED/);
  assert.ok(calls.lastIndexOf('preflight')>calls.indexOf('execute'));
  assert.equal(calls.filter(s=>s==='draft').length,1);
  await click('publish');
  assert.match(await el('saved').textContent(),/已续存/);
  await screenshot('reused-mobile');
  await field('测试主题').fill('改动后');
  assert.ok(await el('review').isHidden()&&await el('output').isHidden());
  assert.deepEqual(errors,[]);
  console.log('Verified form-only flow, repair consent, execution, enrollment, reuse and invalidation',live?'DeepSeek':'offline');
  writeJson(join(dir,'verified-ui.json'),{base,target,fixed,live,calls});
}
