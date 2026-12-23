import {expect,test} from '@playwright/test';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
import {A,B,END} from '../../examples/service-passage/world.js';

async function withPassage(page,baseURL,exercise){
 const root=await mkdtemp(path.join(tmpdir(),'service-passage-')),token=randomBytes(32).toString('hex');let app;const clients=[];
 try{
  app=await startServer({tokens:[{identity:'owner',token}],port:0,root,dataRoot:path.join(root,'assets'),studioOrigins:[new URL(baseURL).origin]});
  const base='http://127.0.0.1:'+app.port;
  const connect=async(name,bearer,endpoint='/mcp')=>{
   const c=new Client({name,version:'1'});clients.push(c);await c.connect(new StreamableHTTPClientTransport(new URL(base+endpoint),{requestInit:{headers:{Authorization:'Bearer '+bearer}}}));return c;
  };
  const owner=await connect('owner',token);
  const raw=(c,name,args={})=>c.callTool({name,arguments:args});
  const call=async(c,name,args={})=>{const r=await raw(c,name,args);expect(r.isError,JSON.stringify(r)).not.toBe(true);return JSON.parse(r.content[0].text);};
  await page.goto('/examples/service-passage/?mcpPort='+app.port);
  await expect(page.locator('#status')).toHaveAttribute('data-state','ready');
  const detected=await page.evaluate(()=>window.servicePassage.trafficPassages());
  expect(detected).toHaveLength(1);
  expect(detected[0]).toMatchObject({id:'auto-passage-1',waitingAreas:expect.any(Array)});
  expect(detected[0].waitingAreas).toHaveLength(4);
  await page.locator('#mcp').click();await expect(page.locator('#mcp-state')).toHaveText('已连接');
  const {worldSessionId}=(await call(owner,'studio_sessions_list')).worlds.find(w=>w.worldId==='service-passage');
  await call(owner,'studio_session_status',{worldSessionId});
  const make=async(actorId)=>{
   const grant=await call(owner,'studio_actor_grant',{worldSessionId,actorId});
   const c=await connect(actorId,grant.token,grant.endpoint);
   return {sense:()=>call(c,'scene_perception'),start:interaction=>call(c,'scene_interact',{requestId:randomUUID(),interaction}),
    invalid:interaction=>raw(c,'scene_interact',{requestId:randomUUID(),interaction}),
    cancel:jobId=>call(c,'scene_cancel',{jobId}),
    async wait(jobId){let result;await expect.poll(async()=>{result=await call(c,'scene_job',{jobId});return result.status;},{timeout:45000}).not.toBe('running');return result;}};
  };
  const a=await make(A),b=await make(B);
  await exercise(a,b);
  await page.locator('#mcp').click();await expect.poll(async()=>(await call(owner,'studio_sessions_list')).worlds.length).toBe(0);
 }finally{for(const c of clients)await c.close().catch(()=>{});await app?.close();await rm(root,{recursive:true,force:true});}
}
const chain=id=>({action:'navigate_route',positions:[[0,0,0],END[id]]});
test('role scoped waypoint chains pass opposite directions through an occupied physical corridor',async({page,baseURL})=>{
 test.setTimeout(120000);
 await withPassage(page,baseURL,async(a,b)=>{
  expect((await a.sense()).actorId).toBe(A);expect((await b.sense()).actorId).toBe(B);
  expect((await b.invalid({...chain(B),actor:A})).isError).toBe(true);
  expect((await b.invalid({action:'navigate_route',positions:Array.from({length:9},()=>[0,0,0])})).isError).toBe(true);
  const aj=await a.start(chain(A)),bj=await b.start(chain(B));
  await expect.poll(async()=> (await page.evaluate(()=>window.servicePassage.telemetry())).movement.some(m=>m.phase==='waiting-passage')).toBe(true);
  expect(await a.wait(aj.id)).toMatchObject({status:'succeeded',verification:'verified',requestedLegs:2,completedLegs:2});
  expect(await b.wait(bj.id)).toMatchObject({status:'succeeded',verification:'verified',requestedLegs:2,completedLegs:2});
  const proof=await page.evaluate(()=>window.servicePassage.proof());
  expect(proof).toMatchObject({status:'world-accepted',verifiedCount:4,sharedTicks:0,continuity:true});
  console.log('service passage browser',JSON.stringify({verifiedCount:proof.verifiedCount,sharedTicks:proof.sharedTicks,minDistance:proof.minDistance,entries:proof.entries,exits:proof.exits}));
 });
});
test('cancel a waiting route through scoped HTTP while the owner completes both legs',async({page,baseURL})=>{
 test.setTimeout(120000);
 await withPassage(page,baseURL,async(a,b)=>{
  await a.sense();await b.sense();const aj=await a.start(chain(A));
  await expect.poll(async()=> (await page.evaluate(()=>window.servicePassage.telemetry())).movement[0].status).toBe('moving');
  const bj=await b.start(chain(B));
  await expect.poll(async()=> (await page.evaluate(()=>window.servicePassage.telemetry())).movement[1].phase).toBe('waiting-passage');
  expect((await b.sense()).motionPhase).toBe('waiting-passage');
  const before=(await page.evaluate(()=>window.servicePassage.telemetry())).positions[1];
  expect(await b.cancel(bj.id)).toMatchObject({cancellationRequested:true});
  expect(await a.wait(aj.id)).toMatchObject({status:'succeeded',verification:'verified',requestedLegs:2,completedLegs:2});
  expect(await b.wait(bj.id)).toMatchObject({status:'cancelled',verification:'unverified'});
  const after=await page.evaluate(()=>window.servicePassage.telemetry());
  const delta=Math.hypot(...after.positions[1].map((x,i)=>x-before[i]));
  expect(delta).toBeLessThan(.08);expect(after.sharedTicks).toBe(0);
  console.log('passage cancel browser',JSON.stringify({waiterDisplacement:delta,sharedTicks:after.sharedTicks}));
 });
});
