import {test,expect} from '@playwright/test';
import {spawn} from 'node:child_process';
import {request as httpRequest} from 'node:http';
import {once} from 'node:events';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('ordinary Life hosted mode shares one durable player and resident world across browser clients and restart',async({browser,baseURL})=>{
  const directory=await mkdtemp(join(tmpdir(),'life-hosted-'));
  const keys=Object.fromEntries(['operator','player','a','b'].map(k=>[k,randomBytes(32).toString('hex')]));
  const origin=new URL(baseURL).origin,contexts=[];let child,exit,port;
  async function start(p=0){
    child=spawn(process.execPath,['apps/life/host.mjs'],{env:{...process.env,LIFE_HOST_DIR:directory,LIFE_UI_ORIGIN:origin,LIFE_HOST_PORT:String(p),
      LIFE_OPERATOR_TOKEN:keys.operator,LIFE_PLAYER_TOKEN:keys.player,LIFE_A_TOKEN:keys.a,LIFE_B_TOKEN:keys.b},stdio:['ignore','pipe','inherit']});
    exit=once(child,'exit');
    let buf='';
    port=await Promise.race([new Promise(resolve=>child.stdout.on('data',chunk=>{
      buf+=chunk;const match=buf.match(/listening on http:\/\/127\.0\.0\.1:(\d+)/);if(match)resolve(Number(match[1]));
    })),exit.then(([code])=>{throw Error('Host exited '+code)})]);
  }
  async function stop(){if(child){child.kill();await exit;child=null;}}
  async function tab(role,seed=false){
    const context=await browser.newContext({baseURL});contexts.push(context);
    const page=await context.newPage();
    if(seed)await page.addInitScript(()=>localStorage.setItem('agentscape.life.district.v1','preserve-local-checkpoint'));
    await page.goto('/apps/life/?mode=host');
    await page.locator('#host-url').fill('http://127.0.0.1:'+port);
    await page.locator('#host-token').fill(keys[role]);
    await page.locator('#host-connect button').click();
    await expect(page.locator('#badge')).toHaveText('宿主模式 · 已连接');
    return page;
  }
  const request=async(path,role,body,source=origin,headers={})=>fetch('http://127.0.0.1:'+port+'/life/'+path,{method:body?'POST':'GET',
    headers:{origin:source,authorization:'Bearer '+keys[role],...(body?{'Content-Type':'application/json'}:{}),...headers},body:body?JSON.stringify(body):undefined});
  const pose=(page,id)=>page.locator('[data-pose="'+id+'"]').getAttribute('data-position');
  async function blueMarker(page){
    const png=(await page.locator('.host-render canvas').screenshot()).toString('base64');
    return page.evaluate(async bytes=>{
      const image=await createImageBitmap(await(await fetch('data:image/png;base64,'+bytes)).blob());
      const canvas=new OffscreenCanvas(image.width,image.height),ctx=canvas.getContext('2d');
      ctx.drawImage(image,0,0);image.close();
      const {data}=ctx.getImageData(0,0,canvas.width,canvas.height);let count=0,sum=0;
      for(let i=0;i<data.length;i+=4)if(data[i]<80&&data[i+1]<130&&data[i+2]>220){count++;sum+=(i/4)%canvas.width;}
      return {count,x:count?sum/count:0};
    },png);
  }
  try{
    await start();
    const player=await tab('player',true),second=await tab('player'),operator=await tab('operator'),a=await tab('a');
    await expect(player.locator('#host-player')).toBeVisible();
    await expect(player.locator('#host-operator')).toBeHidden();
    await expect(a.locator('#host-player')).toBeHidden();
    await expect(a.locator('#host-coffee')).toBeHidden();
    await expect(player.locator('#host-order-status')).toHaveAttribute('data-state','pending');
    await expect(player.locator('#host-wallet')).toHaveText('0');
    await expect(second.locator('#host-wallet')).toHaveText('0');
    await expect(a.locator('#host-operator')).toBeHidden();
    await expect(a.locator('[data-pose]')).toHaveCount(1);
    expect(await player.evaluate(()=>localStorage.getItem('agentscape.life.district.v1'))).toBe('preserve-local-checkpoint');
    // Core pilot has no local Engine: local scene container is absent and corrupt local save is not opened.
    await expect(player.locator('#viewport')).toHaveCount(0);
    await expect(player.locator('.host-render.ready canvas')).toHaveCount(1);
    await expect(player.locator('canvas')).toHaveCount(1);
    await expect.poll(async()=>(await blueMarker(player)).count).toBeGreaterThan(30);
    const initialMarker=await blueMarker(player);
    const v=await (await request('state','player')).json();
    expect(v).not.toHaveProperty('events');expect(v).not.toHaveProperty('receipts');
    expect((await request('state','player',null,'http://evil.test')).status).toBe(403);
    // Fetch normalizes Host. Use raw HTTP to actually exercise the rejection.
    const wrongHost=await new Promise((resolve,reject)=>{
      const req=httpRequest({hostname:'127.0.0.1',port,path:'/life/state',headers:{host:'evil.test',origin,authorization:'Bearer '+keys.player}},
        response=>{response.resume();resolve(response.statusCode);});
      req.on('error',reject);req.end();
    });
    expect(wrongHost).toBe(403);
    expect((await request('state','player',null,origin,{authorization:'Bearer invalid'})).status).toBe(401);
    expect((await request('schedule','player',{})).status).toBe(403);
    expect((await request('walk','a',{})).status).toBe(403);
    expect((await request('walk','operator',{})).status).toBe(403);
    expect((await request('coffee','a',{})).status).toBe(403);
    expect((await request('coffee','operator',{})).status).toBe(403);
    await player.locator('#host-destinations [data-place="shop"]').click();
    await expect(player.locator('#host-receipts')).toContainText('verified');
    const walked=await (await request('state','player')).json(),receipt=walked.playerRequests[0];
    expect(receipt.status).toBe('verified');expect(receipt.steps).toBeGreaterThan(0);
    expect(walked.positions.life_player).toEqual(receipt.position);
    expect(walked.positions.life_player[0]).toBeCloseTo(7,0);
    await expect.poll(()=>pose(second,'life_player')).toBe(JSON.stringify(receipt.position));
    await expect.poll(async()=>(await blueMarker(player)).x).toBeGreaterThan(initialMarker.x+60);
    const finalMarker=await blueMarker(player);expect(finalMarker.count).toBeGreaterThan(30);
    console.log('Committed host player marker pixels',JSON.stringify({before:initialMarker,after:finalMarker}));
    const duplicate={epoch:walked.epoch,id:receipt.id,expectedVersion:0,place:'shop'};
    expect(await(await request('walk','player',duplicate)).json()).toEqual(receipt);
    expect((await request('walk','player',{...duplicate,place:'home'})).status).toBe(400);
    expect((await request('walk','player',{...duplicate,id:randomUUID()})).status).toBe(400);
    expect((await request('walk','player',{...duplicate,actor:'life_resident_a'})).status).toBe(400);
    await operator.locator('#host-schedule').click();
    await expect(operator.locator('#host-receipts')).toContainText('verified',{timeout:30000});
    const finished=await(await request('state','operator')).json();
    expect(finished.receipts[0].status).toBe('verified');
    await expect.poll(()=>pose(player,'life_resident_a')).toBe(JSON.stringify(finished.positions.life_resident_a));
    await expect(a.locator('#host-receipts')).toContainText('verified');
    // A definitively rejected stale version admits no work. Let the host
    // reject a real modified request, then refresh and require a new manual click.
    let rejected;
    const staleVersion=async route=>{
      if(route.request().method()!=='POST'){await route.continue();return;}
      const body=route.request().postDataJSON();rejected=body.id;
      const response=await route.fetch({postData:JSON.stringify({...body,expectedVersion:0})});
      await route.fulfill({response});
    };
    await player.route('**/life/coffee',staleVersion);
    await player.locator('#host-coffee').click();
    await expect(player.locator('#host-intent')).toContainText('LIFE_PLAYER_VERSION_CONFLICT');
    await expect(player.locator('#host-coffee')).toBeEnabled();
    expect((await(await request('state','player')).json()).playerRequests.some(r=>r.id===rejected)).toBe(false);
    await player.unroute('**/life/coffee',staleVersion);
    // Lose the HTTP response AFTER the real server commits; the browser must
    // reconcile the exact request through GET, never issue a second POST.
    let lost,posts=0;
    await player.route('**/life/coffee',async route=>{
      if(route.request().method()!=='POST'){await route.continue();return;}
      posts++;
      const response=await route.fetch({timeout:60000});lost=await response.json();
      await route.abort();
    });
    await player.locator('#host-coffee').click();
    await expect.poll(()=>lost?.status,{timeout:60000}).toBe('verified');
    await expect(player.locator('#host-order-status')).toHaveAttribute('data-state','completed');
    await expect(player.locator('#host-wallet')).toHaveText('12');
    await expect(player.locator('#host-intent')).toContainText(lost.id);
    await expect(player.locator('#host-intent')).toContainText('verified');
    await expect(second.locator('#host-order-status')).toHaveAttribute('data-state','completed');
    await expect(second.locator('#host-wallet')).toHaveText('12');
    await expect(second.locator('#host-coffee-proof')).toContainText('物理支撑已验证');
    await expect(player.locator('#host-coffee')).toBeDisabled();
    expect(posts).toBe(1);
    const finishedCoffee=await(await request('state','player')).json();
    expect(finishedCoffee.economy).toMatchObject({balance:12,orderStatus:'completed',stock:2,supported:true});
    expect(finishedCoffee.economy.receipts).toEqual([lost.wage]);
    expect(finishedCoffee.playerRequests.find(r=>r.id===lost.id)).toEqual(lost);
    expect((await(await request('state','a')).json())).not.toHaveProperty('economy');
    const coffeeDuplicate={id:lost.id,epoch:finishedCoffee.epoch,expectedVersion:walked.playerVersion};
    expect(await(await request('coffee','player',coffeeDuplicate)).json()).toEqual(lost);
    await player.locator('#host-disconnect').click();
    await player.locator('#host-token').fill(keys.player);await player.locator('#host-connect button').click();
    await expect(player.locator('#host-intent')).toContainText(lost.id);
    await expect(player.locator('#host-intent')).toContainText('verified');
    expect(posts).toBe(1);
    const before=await(await request('state','player')).json();
    expect(before.playerRequests).toHaveLength(2);expect(before.economy.balance).toBe(12);
    await player.close();await stop();
    await expect(second.locator('#host-freshness')).toContainText('状态过期');
    await expect(second.locator('#host-destinations [data-place="shop"]')).toBeDisabled();
    await start(port);
    await expect(second.locator('#badge')).toHaveText('宿主模式 · 已连接');
    const reopened=await(await request('state','player')).json();
    expect(reopened.epoch).not.toBe(before.epoch);
    expect(reopened.positions).toEqual(before.positions);expect(reopened.playerRequests).toEqual(before.playerRequests);
    expect(reopened.economy).toEqual(before.economy);
    await expect(second.locator('#host-wallet')).toHaveText('12');
    await expect(second.locator('#host-order-status')).toHaveAttribute('data-state','completed');
    expect(await(await request('coffee','player',{...coffeeDuplicate,epoch:reopened.epoch})).json()).toEqual(lost);
    expect((await(await request('state','player')).json()).economy.balance).toBe(12);
    expect((await request('walk','player',duplicate)).status).toBe(400);
    await expect.poll(()=>pose(second,'life_player')).toBe(JSON.stringify(reopened.positions.life_player));
    const after=await tab('player');
    await expect.poll(()=>pose(after,'life_player')).toBe(JSON.stringify(before.positions.life_player));
    await expect(after.locator('#host-receipts li')).toHaveCount(2);
    await expect(after.locator('#host-wallet')).toHaveText('12');
    await expect(after.locator('#host-coffee')).toBeDisabled();
    await expect(after.locator('.host-render.ready canvas')).toHaveCount(1);
    await after.locator('.host-render canvas').evaluate(canvas=>canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
    await expect(after.locator('#host-view-mode')).toContainText('二维布局');
    await expect(after.locator('#host-map')).toBeVisible();
    await expect.poll(()=>pose(after,'life_player')).toBe(JSON.stringify(before.positions.life_player));
    await after.locator('#host-disconnect').click();
    await expect(after.locator('canvas')).toHaveCount(0);
  }finally{for(const c of contexts)await c.close();await stop();await rm(directory,{recursive:true,force:true});}
});
