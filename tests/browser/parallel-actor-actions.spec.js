import {expect,test} from '@playwright/test';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
import {A,B} from '../../examples/parallel-depot/world.js';

async function withDepot(page,baseURL,exercise){
  const root=await mkdtemp(path.join(tmpdir(),'parallel-depot-')),token=randomBytes(32).toString('hex');
  let app;const clients=[];
  try{
    app=await startServer({tokens:[{identity:'owner',token}],port:0,root,dataRoot:path.join(root,'assets'),studioOrigins:[new URL(baseURL).origin]});
    const base='http://127.0.0.1:'+app.port;
    const connect=async(name,bearer,endpoint='/mcp')=>{
      const client=new Client({name,version:'1'});clients.push(client);
      await client.connect(new StreamableHTTPClientTransport(new URL(base+endpoint),{requestInit:{headers:{Authorization:'Bearer '+bearer}}}));
      return client;
    };
    const raw=(c,name,args={})=>c.callTool({name,arguments:args});
    const call=async(c,name,args={})=>{const r=await raw(c,name,args);expect(r.isError,JSON.stringify(r)).not.toBe(true);return JSON.parse(r.content[0].text);};
    const owner=await connect('owner',token);
    await page.goto('/examples/parallel-depot/?mcpPort='+app.port);
    await expect(page.locator('#status')).toHaveAttribute('data-state','ready');
    await page.locator('#mcp').click();await expect(page.locator('#mcp-state')).toHaveText('已连接');
    const {worldSessionId}=(await call(owner,'studio_sessions_list')).worlds.find(w=>w.worldId==='parallel-depot');
    await call(owner,'studio_session_status',{worldSessionId});
    const makeRole=async(actorId)=>{
      const grant=await call(owner,'studio_actor_grant',{worldSessionId,actorId});
      const c=await connect(actorId,grant.token,grant.endpoint);
      return {observe:()=>call(c,'scene_perception'),
        start:interaction=>call(c,'scene_interact',{requestId:randomUUID(),interaction}),
        rawStart:interaction=>raw(c,'scene_interact',{requestId:randomUUID(),interaction}),
        job:id=>call(c,'scene_job',{jobId:id}),cancel:id=>call(c,'scene_cancel',{jobId:id}),
        async wait(id){let job;await expect.poll(async()=>{job=await this.job(id);return job.status;},{timeout:30000}).not.toBe('running');return job;}
      };
    };
    const a=await makeRole(A),b=await makeRole(B);
    await exercise(a,b,owner,worldSessionId,call,raw);
    await page.locator('#mcp').click();await expect.poll(async()=>(await call(owner,'studio_sessions_list')).worlds.length).toBe(0);
  }finally{for(const c of clients)await c.close().catch(()=>{});await app?.close();await rm(root,{recursive:true,force:true});}
}
test('two separately authenticated roles concurrently collect and deliver distinct physical parcels',async({page,baseURL})=>{
  test.setTimeout(180000);
  await withDepot(page,baseURL,async(a,b)=>{
    const av=await a.observe(),bv=await b.observe();
    const pick=(view,label)=>view.observations.find(o=>o.label===label&&o.actionHints.some(h=>h.name==='pickup'));
    const p=pick(av,'粉色包裹'),q=pick(bv,'绿色包裹');
    expect(p).toBeTruthy();expect(q).toBeTruthy();
    const aj=await a.start({action:'pickup',target:p.id}),bj=await b.start({action:'pickup',target:q.id});
    expect(await a.job(aj.id)).toMatchObject({status:'running'});
    expect(await b.job(bj.id)).toMatchObject({status:'running'});
    await expect.poll(async()=> (await page.evaluate(()=>window.parallelDepot.telemetry())).overlapTicks).toBeGreaterThan(15);
    // Don't race RPCs: both jobs are already active in the same fixed-tick world.
    expect(await a.wait(aj.id)).toMatchObject({status:'succeeded',verification:'verified'});
    expect(await b.wait(bj.id)).toMatchObject({status:'succeeded',verification:'verified'});
    const destination=async(role,label)=>{
      let view=await role.observe(),station=view.observations.find(o=>o.label===label);
      if(!station){
        const memory=view.lastSeen.find(o=>o.label===label);expect(memory).toBeTruthy();
        const [x,,z]=memory.lastSeenPosition;
        const move=await role.start({action:'navigate',position:[x,0,z+2.1]});
        expect(await role.wait(move.id)).toMatchObject({status:'succeeded',verification:'verified'});
        view=await role.observe();station=view.observations.find(o=>o.label===label);
        if(!station){const approach=await role.start({action:'navigate',position:[x,0,z+1.3]});
          expect(await role.wait(approach.id)).toMatchObject({status:'succeeded',verification:'verified'});
          view=await role.observe();station=view.observations.find(o=>o.label===label);}
      }
      expect(station).toBeTruthy();return station.id;
    };
    const d1=await destination(a,'粉色收货工作台'),d2=await destination(b,'绿色收货工作台');
    // Refresh each own view before admitting both jobs.
    await a.observe();await b.observe();
    const ap=await a.start({action:'place',target:d1,surfaceId:'top'}),bp=await b.start({action:'place',target:d2,surfaceId:'top'});
    expect(await a.wait(ap.id)).toMatchObject({status:'succeeded',verification:'verified'});
    expect(await b.wait(bp.id)).toMatchObject({status:'succeeded',verification:'verified'});
    const proof=await page.evaluate(()=>window.parallelDepot.proof());
    expect(proof).toMatchObject({status:'world-accepted',verifiedCount:8});
    console.log('parallel depot browser proof',JSON.stringify({verifiedCount:proof.verifiedCount,overlapTicks:proof.overlapTicks,minDistance:proof.minDistance,sampleCount:proof.sampleCount}));
  });
});
test('resource conflict and scoped cancellation across actual HTTP roles',async({page,baseURL})=>{
  test.setTimeout(120000);
  await withDepot(page,baseURL,async(a,b,owner,id,call,raw)=>{
    const av=await a.observe(),bv=await b.observe();
    const shared=av.observations.find(o=>o.label==='共享备件');
    expect(shared).toBeTruthy();expect(bv.observations.some(o=>o.id===shared.id)).toBe(true);
    const aj=await a.start({action:'pickup',target:shared.id});
    const rejected=await b.rawStart({action:'pickup',target:shared.id});
    expect(rejected.isError).toBe(true);expect(JSON.parse(rejected.content[0].text).code).toBe('ROLE_BUSY');
    await b.observe();const bj=await b.start({action:'navigate',position:[4,0,-1.7]});
    const denied=await raw(owner,'scene_interact',{worldSessionId:id,requestId:randomUUID(),interaction:{action:'navigate',actor:A,position:[0,0,0]}});
    expect(denied.isError).toBe(true);
    await expect.poll(async()=> (await page.evaluate(()=>window.parallelDepot.telemetry())).overlapTicks).toBeGreaterThan(10);
    expect(await a.cancel(aj.id)).toMatchObject({cancellationRequested:true});
    const before=await page.evaluate(()=>window.parallelDepot.telemetry());
    await page.waitForTimeout(500);
    const after=await page.evaluate(()=>window.parallelDepot.telemetry());
    const displacement=(p,q)=>Math.hypot(...p.map((v,i)=>v-q[i]));
    expect(displacement(before.positions[0],after.positions[0])).toBeLessThan(.12);
    expect(displacement(before.positions[1],after.positions[1])).toBeGreaterThan(.15);
    expect(await a.wait(aj.id)).toMatchObject({status:'cancelled',verification:'unverified'});
    expect(await b.wait(bj.id)).toMatchObject({status:'succeeded',verification:'verified'});
    expect((await a.observe()).heldObject).toBeNull();
    console.log('parallel cancellation browser',JSON.stringify({cancelledMotion:displacement(before.positions[0],after.positions[0]),otherMotion:displacement(before.positions[1],after.positions[1])}));
  });
});
