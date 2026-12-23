import {expect,test} from '@playwright/test';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
const A='west-operator',B='east-operator';
test('independent actor bearer clients collaborate through physical world, reject privilege escalation',async({page,baseURL})=>{
  test.setTimeout(180000);
  const root=await mkdtemp(path.join(tmpdir(),'actor-scope-')),token=randomBytes(32).toString('hex'),other=randomBytes(32).toString('hex');
  let app;const clients=[];
  try{
    app=await startServer({tokens:[{identity:'owner',token},{identity:'other',token:other}],port:0,root,dataRoot:path.join(root,'assets'),studioOrigins:[new URL(baseURL).origin]});
    const url='http://127.0.0.1:'+app.port;
    const connect=async (name,bearer,endpoint='/mcp')=>{
      const client=new Client({name,version:'1'});clients.push(client);
      await client.connect(new StreamableHTTPClientTransport(new URL(url+endpoint),{requestInit:{headers:{Authorization:'Bearer '+bearer}}}));
      return client;
    };
    const owner=await connect('owner',token),outsider=await connect('outsider',other);
    const call=async(client,name,args={})=>{const r=await client.callTool({name,arguments:args});expect(r.isError,JSON.stringify(r)).not.toBe(true);return JSON.parse(r.content[0].text);};
    const denied=async(client,name,args={})=>{
      let result;
      try{result=await client.callTool({name,arguments:args});}
      catch(error){expect(error.message).toMatch(/tool|invalid|argument|method/i);return;}
      expect(result.isError).toBe(true);
    };
    await page.goto('/examples/hearing-handoff/?seed=702&mcpPort='+app.port);
    await expect(page.locator('#status')).toHaveAttribute('data-state','ready');
    const goal=await page.locator('#goal').textContent();
    await page.locator('#mcp').click();await expect(page.locator('#mcp-state')).toHaveText('已连接');
    const id=(await call(owner,'studio_sessions_list')).worlds.find(w=>w.worldId==='hearing-handoff')?.worldSessionId;
    expect(id).toBeTruthy();
    // First claim by the owner, then independent credentials scoped to the same world.
    await call(owner,'studio_session_status',{worldSessionId:id});
    await denied(outsider,'studio_actor_grant',{worldSessionId:id,actorId:B});
    const ga=await call(owner,'studio_actor_grant',{worldSessionId:id,actorId:A}),gb=await call(owner,'studio_actor_grant',{worldSessionId:id,actorId:B});
    const a=await connect('producer',ga.token,ga.endpoint),b=await connect('receiver',gb.token,gb.endpoint);
    for(const c of [a,b])expect((await c.listTools()).tools.map(t=>t.name).sort()).toEqual(['scene_cancel','scene_interact','scene_job','scene_perception']);
    for(const endpoint of ['/mcp','/agent-mcp','/files/file_'+randomUUID()]){
      const response=await fetch(url+endpoint,{method:endpoint.startsWith('/files')?'GET':'POST',headers:{Authorization:'Bearer '+gb.token,'Content-Type':'application/json'},...(endpoint.startsWith('/files')?{}:{body:'{}'})});
      expect(response.status).toBe(401);
    }
    await denied(b,'scene_observe',{worldSessionId:id});
    await denied(b,'scene_verify',{criteria:[{kind:'world-valid'}]});
    await denied(b,'scene_perception',{actorIds:[A],view:'diagnostic'});
    await denied(b,'scene_perception',{worldSessionId:randomUUID()});
    await denied(b,'scene_interact',{requestId:randomUUID(),interaction:{action:'navigate',actor:A,position:[0,0,0]}});
    await denied(b,'scene_interact',{requestId:randomUUID(),interaction:{action:'invoke',target:'hidden',name:'pickup',args:{}}});
    const observe=c=>call(c,'scene_perception');
    const actor=client=>{
      const sense=()=>observe(client);
      const start=(interaction,requestId=randomUUID())=>call(client,'scene_interact',{requestId,interaction});
      const wait=async id=>{
        let job;await expect.poll(async()=>{job=await call(client,'scene_job',{jobId:id});return job.status},{timeout:30000}).not.toBe('running');
        expect(job).toEqual({id,status:'succeeded',verification:'verified'});
      };
      return {sense,start,wait,async act(interaction){const started=await start(interaction);await wait(started.id);return started.id;}};
    };
    // Two role-local adapters, neither receives the other's observations or action log.
    const producer=actor(a),receiver=actor(b);
    const initial=await receiver.sense();
    expect(initial.actorId).toBe(B);expect(initial.sounds).toEqual([]);
    expect(initial.observations.some(o=>o.label==='西室交接台'||o.label==='青玉样品'||o.label==='赤陶样品')).toBe(false);
    // Producer policy sees only its own report and user task.
    const produce=async()=>{
      const seen=await producer.sense();expect(seen.actorId).toBe(A);
      const selected=seen.observations.find(o=>goal.includes(o.label)&&o.actionHints.some(h=>h.name==='pickup'));
      expect(selected).toBeTruthy();
      await denied(b,'scene_interact',{requestId:randomUUID(),interaction:{action:'pickup',target:selected.id}});
      const rid=randomUUID(),interaction={action:'pickup',target:selected.id};
      const job=await producer.start(interaction,rid);
      expect(await producer.start(interaction,rid)).toEqual(job);
      await denied(b,'scene_job',{jobId:job.id});await denied(b,'scene_cancel',{jobId:job.id});
      await producer.wait(job.id);
      let carrying=await producer.sense();
      let tray=carrying.observations.find(o=>o.label==='西室交接台');
      if(!tray){
        const memory=carrying.lastSeen.find(o=>o.label==='西室交接台');
        expect(memory).toBeTruthy();
        const [x,,z]=memory.lastSeenPosition;
        await producer.act({action:'navigate',position:[x,0,z+2.2]});
        await producer.sense();await producer.act({action:'navigate',position:[x,0,z+1.25]});
        carrying=await producer.sense();tray=carrying.observations.find(o=>o.label==='西室交接台');
      }
      expect(tray).toBeTruthy();
      await producer.act({action:'place',target:tray.id,surfaceId:'top'});
      await producer.sense();await producer.act({action:'navigate',position:seen.origin});
    };
    await produce();
    // Receiver receives no selected ID or producer position: only own report, goal and audible cue.
    const receive=async()=>{
      const heard=await receiver.sense();
      expect(heard.sounds).toEqual(expect.arrayContaining([expect.objectContaining({category:'handoff.ready',occluded:true})]));
      expect(heard.observations.some(o=>goal.includes(o.label)&&o.actionHints.some(h=>h.name==='pickup'))).toBe(false);
      const mark=heard.observations.find(o=>o.label==='南端通道标记');
      await receiver.act({action:'navigate',position:[mark.position[0],0,4.25]});
      await receiver.sense();await receiver.act({action:'navigate',position:[-1.8,0,4.25]});
      await receiver.sense();await receiver.act({action:'navigate',position:[-1.8,0,.8]});
      const seen=await receiver.sense();
      const piece=seen.observations.find(o=>goal.includes(o.label)&&o.actionHints.some(h=>h.name==='pickup'));
      expect(piece).toBeTruthy();await receiver.act({action:'pickup',target:piece.id});
      const carrying=await receiver.sense();expect(carrying.heldObject).toBe(piece.id);
      const memory=carrying.lastSeen.find(o=>o.label==='东室接收台');expect(memory.locationStatus).toBe('unconfirmed');
      const [x,,z]=memory.lastSeenPosition;
      await receiver.act({action:'navigate',position:[x,0,z+2.2]});await receiver.sense();
      await receiver.act({action:'navigate',position:[x,0,z+1.25]});
      const destination=(await receiver.sense()).observations.find(o=>o.label==='东室接收台');
      expect(destination).toBeTruthy();await receiver.act({action:'place',target:destination.id,surfaceId:'top'});
    };
    await receive();
    const proof=await page.evaluate(()=>window.hearingHandoff.proof());
    expect(proof.report.value).toMatchObject({status:'world-accepted',verifiedCount:6,failedCount:0});
    const t=proof.report.value.audit;
    expect(t.receiverHeard).toBeLessThan(t.receiverDeparted);
    expect(await call(outsider,'studio_actor_revoke',{grantId:ga.grantId})).toEqual({revoked:false});
    expect(await call(owner,'studio_actor_revoke',{grantId:ga.grantId})).toEqual({revoked:true});
    expect((await fetch(url+ga.endpoint,{method:'POST',headers:{Authorization:'Bearer '+ga.token,'Content-Type':'application/json'},body:'{}'})).status).toBe(401);
    expect((await receiver.sense()).actorId).toBe(B);
    await page.locator('#mcp').click();await expect.poll(async()=>(await call(owner,'studio_sessions_list')).worlds.length).toBe(0);
    expect((await fetch(url+gb.endpoint,{method:'POST',headers:{Authorization:'Bearer '+gb.token,'Content-Type':'application/json'},body:'{}'})).status).toBe(401);
  }finally{for(const c of clients)await c.close().catch(()=>{});await app?.close();await rm(root,{recursive:true,force:true});}
});
