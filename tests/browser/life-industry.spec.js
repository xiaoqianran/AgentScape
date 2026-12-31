import {test,expect} from '@playwright/test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('two trades share the hosted district and survive restart between quote and settlement',async({page,baseURL})=>{
  test.setTimeout(360000);
  const directory=await mkdtemp(join(tmpdir(),'life-trades-'));
  const live=process.env.LIFE_LIVE==='1';
  const tokens=Object.fromEntries(['OPERATOR','PLAYER','A','B'].map(k=>['LIFE_'+k+'_TOKEN',randomBytes(32).toString('hex')]));
  let child,exit;
  async function open(){
    child=spawn(process.execPath,[...(live?['--env-file=.env.local']:[]),'apps/life/host.mjs'],{env:{...process.env,...tokens,
      LIFE_HOST_DIR:directory,LIFE_HOST_PORT:'0',LIFE_AUTONOMY:'duo',LIFE_INDUSTRY:live?'model':'rule',LIFE_UI_ORIGIN:new URL(baseURL).origin},
      stdio:['ignore','pipe','inherit']});
    exit=once(child,'exit');
    let log='';
    const port=await Promise.race([new Promise(resolve=>child.stdout.on('data',chunk=>{
      log+=chunk;
      const m=log.match(/127\.0\.0\.1:(\d+)/);
      if(m)resolve(m[1]);
      if(String(chunk).includes('industry tokens'))console.log(String(chunk).trim());
    })),exit.then(()=>{throw Error('host stopped')})]);
    await page.goto('/apps/life/?mode=host');
    await page.locator('#host-url').fill('http://127.0.0.1:'+port);
    await page.locator('#host-token').fill(tokens.LIFE_OPERATOR_TOKEN);
    await page.locator('#host-connect button').click();
    await expect(page.locator('#host-industry')).toBeVisible();
  }
  async function close(){if(child){child.kill();await exit;child=null;}}
  const batch=page.locator('#host-batch');
  try{
    await open();
    await expect(batch).toContainText('第 1 步',{timeout:40000});
    const quote=await batch.textContent();
    await close();await open();
    await expect(batch).toHaveText(quote);
    await page.locator('#host-industry summary').click();
    for(let i=2;i<=6;i++){
      await page.locator('#host-advance').click();
      await expect(batch).toContainText('第 '+i+' 步',{timeout:30000});
    }
    const rows=page.locator('#host-trades li');
    await expect(rows).toHaveCount(3);
    const deliveries=await rows.allTextContents();
    console.log(deliveries);
    for(const row of deliveries)expect(row).toContain(live?'model/model':'rule/rule');
    await page.locator('#host-pause').click();
    await expect(page.locator('#host-pause')).toContainText('恢复');
    await expect(page.locator('#host-advance')).toBeDisabled();
    await close();await open();
    await expect(batch).toContainText('第 6 步');
    await expect(page.locator('#host-advance')).toBeDisabled();
    await expect(rows).toHaveCount(3);
    await page.locator('#host-pause').click();
    await expect(page.locator('#host-advance')).toBeEnabled();
    await page.locator('#host-industry summary').click();
    for(let i=7;i<=29;i++){
      await page.locator('#host-advance').click();
      await expect(batch).toContainText('第 '+i+' 步',{timeout:30000});
      if((await batch.textContent()).includes('停止接单'))break;
      if(i%2===0){
        const row=await rows.first().textContent();
        deliveries.push(row);console.log(i,row);
        expect(row).toContain(live?'model/model':'rule/rule');
      }
    }
    await expect(batch).toContainText('停止接单');
    // The model is free to serve either market first. Check the full run.
    for(const part of ['木板','木凳','纱线','帆布','布包','对方已复现','沿用已有技术'])expect(deliveries.join(' ')).toContain(part);
    const stock=await page.locator('#host-materials').textContent();
    console.log(stock);
    for(const expected of ['原木 0','棉花 0','布包 24','木凳 24'])expect(stock).toContain(expected);
    expect(stock).toMatch(/维修 [1-9]/);
    if(!live)expect(stock).toMatch(/拆解 [1-9]/);
  }finally{await close();await rm(directory,{recursive:true,force:true});}
});

test('shows a real resident request, ownership and the new specialization',async({page,baseURL})=>{
  const {startLifeHttpHost}=await import('../../apps/life/domain/residents/LifeHostHttp.mjs');
  const directory=await mkdtemp(join(tmpdir(),'life-personal-'));
  const tokens=Object.fromEntries(['operator','player','life_resident_a','life_resident_b'].map(k=>[k,randomBytes(32).toString('hex')]));
  let server;
  try{
    server=await startLifeHttpHost({directory,origin:new URL(baseURL).origin,port:0,tokens,
      autonomy:{policy:'duo',industry:{needs:[{after:'work_cafe',need:'工具袋',base:'包覆',finish:'系紧'}]}}});
    await page.goto('/apps/life/?mode=host');
    await page.locator('#host-url').fill('http://127.0.0.1:'+server.port);
    await page.locator('#host-token').fill(tokens.operator);
    await page.locator('#host-connect button').click();
    const needs=page.locator('#host-needs');
    await expect(needs).toContainText('居民 A 需要工具袋（至少开放1面，防护3面）');
    await page.locator('#host-advance').click();
    await expect(needs).toContainText('居民 A 已有帆布·纱线工具袋');
    await expect(needs).toContainText('居民 A 已观察并独立完成拾放');
    await expect(needs).toContainText('袋内备用零件 × 1');
    await expect(needs).toContainText('三侧防落、正面取用');
    await expect(needs).toContainText('试走节省');
    await expect(needs).toContainText('扩大台面后通过');
    await page.locator('#host-industry summary').click();
    await expect(page.locator('#host-skills')).toContainText('居民 B 帆布·纱线工具袋制作');
  }finally{await server?.close();await rm(directory,{recursive:true,force:true});}
});
