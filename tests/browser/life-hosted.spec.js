import {test,expect,chromium} from '@playwright/test';
import {PerspectiveCamera,Vector3,Quaternion} from 'three';
import sharp from 'sharp';
import {spawn} from 'node:child_process';
import {request as httpRequest} from 'node:http';
import {once} from 'node:events';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('ordinary Life hosted mode shares one durable player and resident world across browser clients and restart',async({browser,baseURL},testInfo)=>{
  const directory=await mkdtemp(join(tmpdir(),'life-hosted-'));
  const keys=Object.fromEntries(['operator','player','a','b'].map(k=>[k,randomBytes(32).toString('hex')]));
  const origin=new URL(baseURL).origin,contexts=[],assetDownloads=[];let child,exit,port,afterBrowser;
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
  async function tab(role,seed=false,client=browser,checkFirstConnect=false){
    const context=await client.newContext({baseURL,...(checkFirstConnect?{viewport:{width:390,height:844}}:{})});contexts.push(context);
    const page=await context.newPage();
    page.on('request',r=>{if(/\.(?:glb|gltf|ktx2)(?:\?|$)/i.test(r.url()))assetDownloads.push(r.url());});
    if(seed)await page.addInitScript(()=>localStorage.setItem('agentscape.life.district.v1','preserve-local-checkpoint'));
    if(checkFirstConnect){
      await page.goto('/');
      await page.locator('a[href="/apps/life/?mode=host"]').first().click();
      await expect(page).toHaveURL(/apps\/life\/\?mode=host/);
    }else await page.goto('/apps/life/?mode=host');
    await page.locator('#host-url').fill('http://127.0.0.1:'+port);
    const connect=async token=>{
      await page.locator('#host-token').fill(token);
      await page.locator('#host-connect button').click();
    };
    if(checkFirstConnect){
      await connect(keys[role]); // The real host has been stopped before the first attempt.
      await expect(page.locator('#host-status')).toContainText('请确认宿主已启动');
      await expect(page.locator('#host-freshness')).toHaveText('尚无已验证位置');
      await expect(page.locator('#host-connect')).toBeVisible();
      await expect(page.locator('#host-token')).toHaveValue('');
      await expect(page.locator('#host-player')).toBeHidden();
      await expect(page.locator('canvas')).toHaveCount(0);
      await start(port);
      await connect(randomBytes(32).toString('hex'));
      await expect(page.locator('#host-status')).toContainText('令牌无效');
      await expect(page.locator('#host-freshness')).toHaveText('尚无已验证位置');
    }
    await connect(keys[role]);
    await expect(page.locator('#badge')).toHaveText('宿主模式 · 已连接');
    if(checkFirstConnect){
      await page.evaluate(()=>window.scrollTo(0,0));
      await expect(page.locator('#host-coffee')).toBeInViewport({ratio:1});
      await expect(page.locator('#host-current-location')).toHaveText('当前位置 · 住宅');
      await expect(page.locator('#host-next-hint')).toContainText('步行前往咖啡店');
      await page.setViewportSize({width:1280,height:720});
    }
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
  async function frame(page,name){
    const png=await page.locator('.host-render.ready canvas').screenshot();
    await testInfo.attach(name,{body:png,contentType:'image/png'});
    return sharp(png).removeAlpha().raw().toBuffer({resolveWithObject:true});
  }
  // The existing camera looks at the district origin. Project the actual
  // solver-committed lamp shade center, then compare pixels at both supports.
  function shadeRegion(image,transform){
    const {width,height}=image.info;
    const camera=new PerspectiveCamera(45,width/height,.05,120);
    camera.position.set(1,23,31);camera.lookAt(0,0,0);camera.updateMatrixWorld();
    const point=new Vector3(0,.465,0).applyQuaternion(new Quaternion(...transform.quaternion)).add(new Vector3(...transform.position)).project(camera);
    const x=Math.round((point.x+1)*width/2),y=Math.round((1-point.y)*height/2);
    return {x,y,r:Math.max(5,Math.ceil(height*.015))};
  }
  function changedPixels(a,b,{x,y,r}){
    expect(a.info).toMatchObject({width:b.info.width,height:b.info.height,channels:3});
    let count=0;
    for(let j=y-r;j<=y+r;j++)for(let i=x-r;i<=x+r;i++){
      const at=(j*a.info.width+i)*3;
      if(Math.max(...[0,1,2].map(k=>Math.abs(a.data[at+k]-b.data[at+k])))>=12)count++;
    }
    return count;
  }
  async function lostShop(path,button,expectedState){
    let result,posts=0;
    const drop=async route=>{
      if(route.request().method()!=='POST'){await route.continue();return;}
      posts++;const response=await route.fetch({timeout:60000});result=await response.json();await route.abort();
    };
    await playerRef.route('**/life/'+path,drop);
    await playerRef.locator(button).click();
    await expect.poll(()=>result?.status,{timeout:60000}).toBe('verified');
    await expect(playerRef.locator('#host-lamp-status')).toHaveAttribute('data-state',expectedState);
    await expect(playerRef.locator('#host-intent')).toContainText(result.id);
    await expect(playerRef.locator('#host-intent')).toContainText('verified');
    expect(posts).toBe(1);await playerRef.unroute('**/life/'+path,drop);return result;
  }
  let playerRef;
  try{
    await start();await stop();
    const player=await tab('player',true,browser,true),second=await tab('player'),operator=await tab('operator'),a=await tab('a');playerRef=player;
    await expect(player.locator('#host-player')).toBeVisible();
    await expect(player.locator('#host-operator')).toBeHidden();
    await expect(a.locator('#host-player')).toBeHidden();
    await expect(a.locator('#host-coffee')).toBeHidden();
    await expect(a.locator('#host-buy-lamp')).toBeHidden();
    await expect(player.locator('#host-buy-lamp')).toBeHidden();
    await expect(player.locator('#host-place-lamp')).toBeHidden();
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
    await expect(player.locator('#host-return')).toBeVisible();
    expect(await player.evaluate(()=>JSON.stringify(localStorage))).not.toContain(keys.player);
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
    await player.evaluate(key=>{
      localStorage.setItem('agentscape.life.visit.'+key+'.player',JSON.stringify({minute:0,requests:0}));
    },finishedCoffee.worldKey);
    await player.locator('#host-token').fill(keys.player);await player.locator('#host-connect button').click();
    await expect(player.locator('#host-intent')).toContainText(lost.id);
    await expect(player.locator('#host-intent')).toContainText('verified');
    await expect(player.locator('#host-return')).toContainText('新增 2 条玩家请求');
    expect(posts).toBe(1);
    expect((await request('buy-lamp','a',{})).status).toBe(403);
    expect((await request('place-lamp','operator',{})).status).toBe(403);
    await expect(player.locator('#host-buy-lamp')).toBeEnabled();
    const bought=await lostShop('buy-lamp','#host-buy-lamp','owned');
    await expect(second.locator('#host-wallet')).toHaveText('4');
    await expect(second.locator('#host-lamp-status')).toHaveAttribute('data-state','owned');
    const purchased=await(await request('state','player')).json();
    expect(purchased.economy.lamp).toMatchObject({ownerId:'life_player',onCounter:true,installed:false});
    expect(purchased.economy.receipts).toEqual([lost.wage,bought.purchase]);
    expect(bought.purchase.amount).toBe(8);
    expect(purchased.objects.shop_lamp.position[0]).toBeCloseTo(7,0);
    const buyDuplicate={id:bought.id,epoch:purchased.epoch,expectedVersion:finishedCoffee.playerVersion};
    expect(await(await request('buy-lamp','player',buyDuplicate)).json()).toEqual(bought);
    const counterFrame=await frame(second,'台灯购买后仍在商店柜台');
    await expect(player.locator('#host-place-lamp')).toBeEnabled();
    const placed=await lostShop('place-lamp','#host-place-lamp','installed');
    await expect(second.locator('#host-lamp-status')).toHaveAttribute('data-state','installed');
    await expect(second.locator('#host-lamp-proof')).toContainText('住宅桌面物理支撑已验证');
    const before=await(await request('state','player')).json();
    expect(before.playerRequests).toHaveLength(4);expect(before.economy.balance).toBe(4);
    expect(before.economy.receipts).toEqual(purchased.economy.receipts);
    expect(before.economy.lamp).toMatchObject({ownerId:'life_player',onCounter:false,installed:true});
    expect(placed).toMatchObject({objectId:'shop_lamp',supportId:'home_desk'});
    expect(before.objects.shop_lamp.position[0]).toBeCloseTo(-7,0);
    expect(before.objects.shop_lamp.position[1]).toBeCloseTo(1.08,1);
    const homeFrame=await frame(second,'同一台灯已经放置于住宅桌面');
    const counterRegion=shadeRegion(counterFrame,purchased.objects.shop_lamp),homeRegion=shadeRegion(homeFrame,before.objects.shop_lamp);
    const removed=changedPixels(counterFrame,homeFrame,counterRegion),appeared=changedPixels(counterFrame,homeFrame,homeRegion);
    expect(removed).toBeGreaterThan(4);expect(appeared).toBeGreaterThan(4);
    const placeDuplicate={id:placed.id,epoch:before.epoch,expectedVersion:purchased.playerVersion};
    expect(await(await request('place-lamp','player',placeDuplicate)).json()).toEqual(placed);
    await player.close();await stop();
    await expect(second.locator('#host-freshness')).toContainText('状态过期；显示最后一次提交');
    await expect(second.locator('#host-status')).toContainText('恢复后会自动刷新');
    await expect(second.locator('#host-connect')).toBeHidden();
    await expect(second.locator('#host-wallet')).toHaveText('4');
    await expect(second.locator('#host-destinations [data-place="shop"]')).toBeDisabled();
    await start(port);
    await expect(second.locator('#badge')).toHaveText('宿主模式 · 已连接');
    const reopened=await(await request('state','player')).json();
    expect(reopened.epoch).not.toBe(before.epoch);
    expect(reopened.positions).toEqual(before.positions);expect(reopened.playerRequests).toEqual(before.playerRequests);
    expect(reopened.economy).toEqual(before.economy);
    await expect(second.locator('#host-wallet')).toHaveText('4');
    await expect(second.locator('#host-order-status')).toHaveAttribute('data-state','completed');
    expect(await(await request('coffee','player',{...coffeeDuplicate,epoch:reopened.epoch})).json()).toEqual(lost);
    expect(await(await request('buy-lamp','player',{...buyDuplicate,epoch:reopened.epoch})).json()).toEqual(bought);
    expect(await(await request('place-lamp','player',{...placeDuplicate,epoch:reopened.epoch})).json()).toEqual(placed);
    expect((await(await request('state','player')).json()).economy.balance).toBe(4);
    expect((await request('walk','player',duplicate)).status).toBe(400);
    await expect.poll(()=>pose(second,'life_player')).toBe(JSON.stringify(reopened.positions.life_player));
    afterBrowser=await chromium.launch({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    const after=await tab('player',false,afterBrowser);
    await expect.poll(()=>pose(after,'life_player')).toBe(JSON.stringify(before.positions.life_player));
    await expect(after.locator('#host-receipts li')).toHaveCount(4);
    await expect(after.locator('#host-wallet')).toHaveText('4');
    await expect(after.locator('#host-lamp-status')).toHaveAttribute('data-state','installed');
    await expect(after.locator('#host-buy-lamp')).toBeDisabled();await expect(after.locator('#host-place-lamp')).toBeDisabled();
    await expect(after.locator('#host-coffee')).toBeDisabled();
    await expect(after.locator('.host-render.ready canvas')).toHaveCount(1);
    const reopenedFrame=await frame(after,'新浏览器重启后住宅台灯实景');
    const homeMismatch=changedPixels(homeFrame,reopenedFrame,homeRegion),counterMismatch=changedPixels(homeFrame,reopenedFrame,counterRegion);
    expect(homeMismatch).toBeLessThanOrEqual(2);expect(counterMismatch).toBeLessThanOrEqual(2);
    console.log('Committed lamp render evidence',JSON.stringify({counterRegion,homeRegion,removed,appeared,homeMismatch,counterMismatch,
      before:purchased.objects.shop_lamp,after:reopened.objects.shop_lamp}));
    await after.locator('.host-render canvas').evaluate(canvas=>canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
    await expect(after.locator('#host-view-mode')).toContainText('二维布局');
    await expect(after.locator('#host-map')).toBeVisible();
    await expect.poll(()=>pose(after,'life_player')).toBe(JSON.stringify(before.positions.life_player));
    await after.locator('#host-clear').click();
    await expect(after.locator('#host-service')).toContainText('回收 1 个');
    await after.locator('#host-restock').click();
    await expect(after.locator('#host-service')).toContainText('店内 3 份，商店余 8 份');
    await expect(after.locator('#host-wallet')).toHaveText('4');
    await after.locator('#host-disconnect').click();
    await stop();await start(port);
    const returned=await tab('player');
    await expect(returned.locator('#host-coffee-proof')).toContainText('原工资保留');
    await expect(returned.locator('#host-service')).toContainText('玩家 运回 1 份');
    await expect(returned.locator('#host-clear')).toBeHidden();
    await expect(returned.locator('#host-restock')).toBeHidden();
    await expect(after.locator('canvas')).toHaveCount(0);
    for(let n=2;n<=4;n++){
      await returned.locator('#host-serve').click();
      await expect(returned.locator('#host-service')).toContainText('已送达 '+n+' 杯');
      if(n<4){
        await returned.locator('#host-clear').click();
        await expect(returned.locator('#host-service')).toContainText('回收 '+n+' 个');
      }
    }
    await expect(returned.locator('#host-wallet')).toHaveText('40');
    await returned.locator('#host-restock').click();
    await expect(returned.locator('#host-service')).toContainText('店内 3 份，商店余 5 份');
    await stop();await start(port);
    const last=await tab('player');
    await expect(last.locator('#host-wallet')).toHaveText('40');
    await expect(last.locator('#host-service')).toContainText('已送达 4 杯');
    await after.locator('#host-token').fill(keys.player);
    await after.locator('#host-connect button').click();
    await expect(after.locator('#host-return')).toContainText('咖啡店新交付 3 杯');
    await expect(after.locator('#host-return')).toContainText('已回收 2 个杯子');
    await expect(after.locator('#host-return')).toContainText('最近补货 3 份');
    expect(assetDownloads).toEqual([]);
  }finally{for(const c of contexts)await c.close();await afterBrowser?.close();await stop();await rm(directory,{recursive:true,force:true});}
});
