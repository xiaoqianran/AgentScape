import {expect,test} from '@playwright/test';
import {randomBytes,randomUUID} from 'node:crypto';
import {fork} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';

const A='life_resident_a',B='life_resident_b',P='life_player';
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
test('ordinary Life pairs two independent resident policies with the sole player world, saves and reloads',async({page,baseURL})=>{
  test.setTimeout(240000);
  const root=await mkdtemp(path.join(tmpdir(),'life-managed-residents-'));
  const token=randomBytes(32).toString('hex'),otherToken=randomBytes(32).toString('hex');
  const clients=[],children=new Set(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  let app;
  try{
    app=await startServer({tokens:[{identity:'owner',token},{identity:'other',token:otherToken}],port:0,root,dataRoot:path.join(root,'assets'),studioOrigins:[new URL(baseURL).origin],security:{rate:Infinity},registerActorExtensions:()=>{throw Error('Scoped navigation role must not inherit host extensions');}});
    const url='http://127.0.0.1:'+app.port;
    const connect=async(name,bearer,endpoint='/mcp')=>{
      const client=new Client({name,version:'1'});clients.push(client);
      await client.connect(new StreamableHTTPClientTransport(new URL(url+endpoint),{requestInit:{headers:{Authorization:'Bearer '+bearer}}}));
      return client;
    };
    const call=async(c,name,args={})=>{
      const r=await c.callTool({name,arguments:args});expect(r.isError,JSON.stringify(r)).not.toBe(true);return JSON.parse(r.content[0].text);
    };
    const denied=async(c,name,args={})=>{
      const r=await c.callTool({name,arguments:args});expect(r.isError,JSON.stringify(r)).toBe(true);
    };
    const owner=await connect('owner',token),other=await connect('other',otherToken);
    const listed=()=>call(owner,'studio_sessions_list');
    const state=()=>page.locator('#resident-state');
    const pose=async id=>JSON.parse(await page.locator('#pose-'+id).getAttribute('data-position'));
    const ready=page.getByRole('status');
    await page.goto('/apps/life/');
    await expect(ready).toContainText('欢迎来到晨光街区',{timeout:90000});
    await expect(page.locator('#viewport canvas')).toHaveCount(1);
    expect((await listed()).worlds).toEqual([]);
    await page.locator('#resident-tools summary').click();
    await expect(state()).toHaveText('未连接');
    const pair=await call(owner,'studio_pair_create');
    await page.locator('#resident-endpoint').fill(url);
    await page.locator('#resident-code').fill(pair.pairCode);
    await page.locator('#resident-connect').click();
    await expect(state()).toHaveText('已连接（仅观察与步行）');
    expect(await page.locator('#resident-code').inputValue()).toBe('');
    const worlds=(await listed()).worlds;
    expect(worlds).toHaveLength(1);
    expect(worlds[0]).toMatchObject({mode:'paired',worldId:'life-district',worldSessionId:pair.worldSessionId});
    expect((await call(other,'studio_sessions_list')).worlds).toEqual([]);
    const grantArgs=id=>({worldSessionId:pair.worldSessionId,actorId:id,ttlSeconds:180});
    await denied(other,'studio_actor_grant',grantArgs(A));
    await denied(owner,'studio_actor_grant',grantArgs(P));
    await denied(owner,'studio_actor_grant',grantArgs('shop_lamp'));
    await denied(owner,'studio_actor_grant',grantArgs('not_a_resident'));
    await denied(owner,'studio_actor_grant',{...grantArgs(A),worldSessionId:randomUUID()});
    const ga=await call(owner,'studio_actor_grant',grantArgs(A)),gb=await call(owner,'studio_actor_grant',grantArgs(B));
    expect(ga.worldSessionId).toBe(pair.worldSessionId);expect(gb.worldSessionId).toBe(pair.worldSessionId);
    const runtimeId=worlds[0].runtimeId;
    const ca=await connect('probe-A',ga.token,ga.endpoint),cb=await connect('probe-B',gb.token,gb.endpoint);
    expect((await ca.listTools()).tools.map(t=>t.name).sort()).toEqual(['scene_cancel','scene_interact','scene_job','scene_perception']);
    await denied(ca,'scene_perception',{actorIds:[B]});
    await denied(ca,'scene_interact',{requestId:randomUUID(),interaction:{action:'navigate',actor:B,position:[0,0,0]}});
    const observed=await call(ca,'scene_perception');
    expect(observed.actorId).toBe(A);expect(observed.observations.every(x=>!x.actionHints.length)).toBe(true);
    await denied(ca,'scene_interact',{requestId:randomUUID(),interaction:{action:'pickup',target:'shop_lamp'}});
    expect((await fetch(url+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+ga.token,'Content-Type':'application/json'},body:'{}'})).status).toBe(401);
    const original=[await pose(P),await pose(A),await pose(B)];
    // A successful navigation and its displayed position must be published together.
    // Independent polling may still hold the previous in-flight position.
    await page.evaluate(()=>{
      const status=document.querySelector('#status'),player=document.querySelector('#pose-life_player');
      const observer=new MutationObserver(records=>{
        if(!status.textContent.includes('已到达咖啡店'))return;
        observer.disconnect();
        window.lifeArrivalPoseEvidence={position:JSON.parse(player.dataset.position),
          published:records.some(r=>r.target===player&&r.attributeName==='data-position')};
      });
      observer.observe(status,{childList:true,subtree:true,characterData:true});
      observer.observe(player,{attributes:true,attributeFilter:['data-position']});
    });
    await page.getByRole('button',{name:'咖啡店',exact:true}).click();
    await expect(ready).toContainText('已到达咖啡店',{timeout:90000});
    const arrival=await page.evaluate(()=>window.lifeArrivalPoseEvidence);
    console.log('LIFE_M3_ARRIVAL_POSITION',JSON.stringify(arrival));
    expect(arrival?.published).toBe(true);
    const player=arrival.position;expect(dist(player,[0,0,.7])).toBeLessThan(.3);
    const run=(grant,position)=>new Promise((resolve,reject)=>{
      const child=fork(new URL('../../dev/acceptance/life-managed-resident-policy.mjs',import.meta.url),[],{stdio:['ignore','ignore','inherit','ipc']});
      children.add(child);let output;
      const timer=setTimeout(()=>{child.kill();reject(Error('RESIDENT_TIMEOUT'));},120000);
      child.on('message',m=>output=m);child.on('error',reject);
      child.on('exit',code=>{clearTimeout(timer);children.delete(child);if(code!==0||!output||output.error)reject(Error(JSON.stringify(output)));else resolve(output);});
      child.send({url:url+grant.endpoint,token:grant.token,position});
    });
    const [a,b]=await Promise.all([run(ga,[-14,0,.7]),run(gb,[14,0,.7])]);
    expect(a.pid).not.toBe(b.pid);expect(a.final.actorId).toBe(A);expect(b.final.actorId).toBe(B);
    expect(dist(a.final.origin,[-14,0,.7])).toBeLessThan(.3);
    expect(dist(b.final.origin,[14,0,.7])).toBeLessThan(.3);
    expect(dist(original[1],a.final.origin)).toBeGreaterThan(2);
    expect(dist(original[2],b.final.origin)).toBeGreaterThan(2);
    await denied(cb,'scene_job',{jobId:a.job.id});await denied(cb,'scene_cancel',{jobId:a.job.id});
    const savedPos=[player,a.final.origin,b.final.origin];
    for(let i=0;i<3;i++){await expect.poll(async()=>dist(await pose([P,A,B][i]),savedPos[i])).toBeLessThan(.12);}
    await expect(page.locator('#save')).toBeEnabled();
    await page.locator('#save').click();
    await expect(ready).toContainText('已保存');
    const saved=await page.evaluate(()=>localStorage.getItem('agentscape.life.district.v1'));
    for(const credential of [ga.token,gb.token,pair.pairCode,app.studioBridge.sessions.get(pair.worldSessionId).token])
      expect(saved).not.toContain(credential);
    const before=[await pose(P),await pose(A),await pose(B)];
    await page.reload();
    await expect(ready).toContainText('已恢复街区存档',{timeout:90000});
    await expect(page.locator('#viewport canvas')).toHaveCount(1);
    await page.locator('#resident-tools summary').click();
    await expect(state()).toHaveText('未连接');
    const after=[await pose(P),await pose(A),await pose(B)];
    for(let i=0;i<3;i++)expect(dist(after[i],before[i])).toBeLessThan(.12);
    const oldHttp=grant=>fetch(url+'/actor-mcp',{method:'POST',headers:{Authorization:'Bearer '+grant.token,'Content-Type':'application/json'},body:'{}'}).then(r=>r.status);
    await expect.poll(()=>oldHttp(ga),{timeout:10000}).toBe(401);
    expect(await oldHttp(gb)).toBe(401);expect((await listed()).worlds).toEqual([]);
    const next=await call(owner,'studio_pair_create');
    await page.locator('#resident-endpoint').fill(url);await page.locator('#resident-code').fill(next.pairCode);await page.locator('#resident-connect').click();
    await expect(state()).toHaveText('已连接（仅观察与步行）');
    const newGrant=await call(owner,'studio_actor_grant',{...grantArgs(A),worldSessionId:next.worldSessionId});
    const fresh=await connect('restored-A',newGrant.token,newGrant.endpoint);
    expect(dist((await call(fresh,'scene_perception')).origin,before[1])).toBeLessThan(.12);
    expect((await listed()).worlds[0].runtimeId).not.toBe(runtimeId);
    const activeJob=await call(fresh,'scene_interact',{requestId:randomUUID(),interaction:{action:'navigate',position:[7,0,4.5]}});
    expect(activeJob.status).toBe('running');
    await expect(page.locator('#save')).toBeDisabled();
    await expect(page.getByRole('button',{name:'咖啡店',exact:true})).toBeDisabled();
    await page.locator('#resident-disconnect').click();await expect(state()).toHaveText('未连接');
    await expect(page.locator('#save')).toBeEnabled();
    expect(dist(await pose(A),[7,0,4.5])).toBeGreaterThan(2);
    await expect.poll(()=>oldHttp(newGrant)).toBe(401);
    expect(errors).toEqual([]);
    console.log('LIFE_M3_MANAGED_RESIDENTS',JSON.stringify({original,before,after,player,a:{pid:a.pid,job:a.job,final:a.final.origin},b:{pid:b.pid,job:b.job,final:b.final.origin},oldHttp:401,canvas:1,restoredRuntime:true}));
  }finally{
    for(const child of children)child.kill();
    for(const c of clients)await c.close().catch(()=>{});
    await app?.close();await rm(root,{recursive:true,force:true});
  }
});
