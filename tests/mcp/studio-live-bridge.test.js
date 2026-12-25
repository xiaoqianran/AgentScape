import {describe,it,expect,vi} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {setImmediate as yieldLoop} from 'node:timers/promises';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
import {StudioLiveBridge} from '../../apps/mcp-server/StudioLiveBridge.js';
import {createSession} from '../../application/createSession.js';
import {createBlankWorld} from '../../modules/world/content/blankWorld.js';
import {StudioLiveBridgeClient} from '../../apps/studio/bridge/StudioLiveBridgeClient.js';

const origin='http://127.0.0.1:5173';
const randomToken=()=>randomBytes(32).toString('hex');
const requestJson=async(url,data,headers={})=>{
  const res=await fetch(url,{method:'POST',headers:{'content-type':'application/json',Origin:origin,...headers},body:JSON.stringify(data)});
  return {status:res.status,body:await res.json()};
};

describe('Studio Live Bridge through real MCP HTTP',()=>{
  it('reads local project metadata without waiting for a shared repository request',async()=>{
    const read=vi.fn(()=>({revision:3,project:{id:'local'}}));
    const refresh=vi.fn(options=>{if(options?.shared!==false)throw Error('Unexpected shared network dependency');});
    const result=await StudioLiveBridgeClient.prototype.execute.call({codeProjects:{read,refresh}},
      {method:'project',args:{operation:'read'}});
    expect(result).toMatchObject({revision:3,project:{id:'local'}});
    expect(refresh).toHaveBeenCalledWith({shared:false});
  });
  it('cleans pending RPCs and queues after a timeout',async()=>{
    const broker=new StudioLiveBridge({rpcTimeoutMs:20});
    try{
      const pair=broker.pair('alice');
      broker.connect(pair.pairCode);
      const work=broker.call('alice',pair.worldSessionId,'observe',{}, {requestId:'idempotent-task'});
      await expect(work).rejects.toMatchObject({code:'STUDIO_TIMEOUT'});
      const entry=broker.ownerSession('alice',pair.worldSessionId);
      expect(entry.pending.size).toBe(0);
      expect(entry.queue).toHaveLength(0);
      await expect(broker.call('alice',pair.worldSessionId,'observe',{}, {requestId:'idempotent-task'})).rejects.toMatchObject({code:'STUDIO_TIMEOUT'});
    }finally{broker.dispose();}
  });
  it('defaults bridge timing to a 60s budget and accepts timing options through startServer',async()=>{
    const broker=new StudioLiveBridge();
    expect(broker.heartbeatMs).toBe(60000);
    expect(broker.rpcTimeoutMs).toBe(60000);
    broker.dispose();
    const root=await mkdtemp(path.join(tmpdir(),'agentscape-studio-bridge-options-'));
    const app=await startServer({tokens:[{identity:'local',token:randomToken()}],port:0,root,
      dataRoot:path.join(root,'assets'),studioBridgeOptions:{rpcTimeoutMs:4321,heartbeatMs:2345}});
    try{
      expect(app.studioBridge.rpcTimeoutMs).toBe(4321);
      expect(app.studioBridge.heartbeatMs).toBe(2345);
    }finally{
      await app.close();await rm(root,{recursive:true,force:true});
    }
  });
  it('requires human pairing, enforces ownership, forwards Scene calls and revokes on world switch',async()=>{
    const root=await mkdtemp(path.join(tmpdir(),'agentscape-studio-bridge-'));
    const tokens=[{identity:'alice',token:randomToken()},{identity:'bob',token:randomToken()}];
    const app=await startServer({tokens,port:0,root,dataRoot:path.join(root,'assets')});
    const transport=new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${app.port}/mcp`),
      {requestInit:{headers:{Authorization:'Bearer '+tokens[0].token}}});
    const otherTransport=new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${app.port}/mcp`),
      {requestInit:{headers:{Authorization:'Bearer '+tokens[1].token}}});
    const client=new Client({name:'studio-live-test',version:'1'});
    const bob=new Client({name:'studio-other-owner',version:'1'});
    const session=createSession(null,{environmentFactory:()=>createBlankWorld({id:'studio-test-empty'})});
    await session.world.init();
    const page=new StudioLiveBridgeClient({
      world:session.world,scene:session.scene,serverUrl:`http://127.0.0.1:${app.port}`,
      fetchImpl:(url,init)=>fetch(url,{...init,headers:{...init.headers,Origin:origin}})
    });
    const call=async(mcp,name,args={})=>{
      const result=await mcp.callTool({name,arguments:args});
      return {isError:!!result.isError,...JSON.parse(result.content[0].text)};
    };
    try{
      await client.connect(transport);
      await bob.connect(otherTransport);
      const listed=(await client.listTools()).tools.map(tool=>tool.name);
      expect(listed).toEqual(expect.arrayContaining(['studio_pair_create','studio_session_status','session_attach','studio_session_close']));
      const pair=await call(client,'studio_pair_create');
      const worldSessionId=pair.worldSessionId;
      expect(pair.pairCode).toHaveLength(64);
      expect((await call(client,'session_attach',{worldSessionId})).code).toBe('STUDIO_DISCONNECTED');
      expect((await call(bob,'studio_session_status',{worldSessionId})).code).toBe('SESSION_NOT_FOUND');
      expect((await call(bob,'scene_observe',{worldSessionId})).code).toBe('SESSION_NOT_FOUND');
      expect((await requestJson(`http://127.0.0.1:${app.port}/studio-bridge/connect`,
        {pairCode:pair.pairCode},{Origin:'https://evil.test'})).status).toBe(403);
      await page.connect(pair.pairCode);
      expect((await call(client,'session_attach',{worldSessionId})).connected).toBe(true);
      expect((await requestJson(`http://127.0.0.1:${app.port}/studio-bridge/connect`,
        {pairCode:pair.pairCode})).status).toBe(400);

      expect(await call(client,'scene_commerce',{worldSessionId,request:{operation:'status'}}))
        .toMatchObject({isError:false,value:{configured:false}});
      const keyframes=await call(client,'scene_keyframes',{worldSessionId,request:{operation:'status'}});
      expect(keyframes).toMatchObject({isError:false,value:{duration:0}});
      const track={id:'sky',kind:'environment',keyframes:[{tick:0,value:{weather:'clear',daylight:1}},{tick:60,value:{weather:'fog',daylight:0}}]};
      const replacement=await call(client,'scene_keyframes',{worldSessionId,requestId:randomUUID(),request:{operation:'replace',tracks:[track]}});
      expect(replacement).toMatchObject({isError:false,value:{duration:60}});
      const seek=await call(client,'scene_keyframes',{worldSessionId,requestId:randomUUID(),request:{operation:'seek',tick:30}});
      expect(seek).toMatchObject({isError:false,value:{playhead:30,environment:{daylight:.5}}});
      expect(session.world.timeline.environmentState().daylight).toBe(.5);
      expect((await call(bob,'scene_keyframes',{worldSessionId,request:{operation:'status'}})).code).toBe('SESSION_NOT_FOUND');
      const thermalList=await call(client,'scene_thermal',{worldSessionId,operation:'list'});
      expect(thermalList.value).toEqual([]);
      const initial=await call(client,'scene_observe',{worldSessionId});
      expect(initial.objects).toHaveLength(0);
      expect(initial.portals).toEqual([]);
      const perception=await call(client,'scene_perception',{worldSessionId,actorIds:['missing']});
      expect(perception).toMatchObject({isError:false,schema:'agentscape.perception-batch.v1',observations:[{actorId:'missing',status:'actor-not-found'}]});
      expect((await call(bob,'scene_perception',{worldSessionId,actorIds:['missing']})).code).toBe('SESSION_NOT_FOUND');
      const added=await call(client,'scene_add_model',{worldSessionId,requestId:randomUUID(),
        model:{id:'live_cup',asset:'builtin://cup',position:[0,0,0]}});
      expect(added.id).toBe('live_cup');
      expect(session.world.store.has('live_cup')).toBe(true);
      expect((await call(client,'scene_observe',{worldSessionId,target:'live_cup'})).source).toBe('asset');
      const operate = (mcp,operation,params,scope={}) => call(mcp,'world_operation_execute',{version:1,operation,params,worldSessionId,...scope});
      const physics = await operate(client,'physics.inspect',{id:'live_cup'});
      expect(physics).toMatchObject({ok:true,data:{id:'live_cup',source:'solver',bodyType:'dynamic'}});
      expect(physics.data.position).toEqual(session.world.physics.getPosition('live_cup'));
      expect(await operate(bob,'physics.inspect',{id:'live_cup'}))
        .toMatchObject({ok:false,error:{code:'SESSION_NOT_FOUND'}});
      expect(await operate(client,'navigation.preview',{actor:'live_cup',position:[1,0,1]}))
        .toMatchObject({ok:false,error:{code:'ACTOR_NOT_AGENT'}});
      await session.scene.addModel({id:'live_actor',asset:'builtin://agent',position:[-2,0,2]});
      const grant=await call(client,'studio_actor_grant',{worldSessionId,actorId:'live_actor'});
      expect(grant.isError).toBe(false);
      const role=new Client({name:'life-sdk-actor-boundary',version:'1'});
      try{
        await role.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${app.port}${grant.endpoint}`),
          {requestInit:{headers:{Authorization:'Bearer '+grant.token}}}));
        const roleTools=(await role.listTools()).tools.map(tool=>tool.name);
        expect(roleTools).toContain('scene_perception');
        expect(roleTools).not.toContain('scene_commerce');
        expect(roleTools.some(name=>name.startsWith('world_operation_'))).toBe(false);
        for(const [name,args] of [
          ['world_operation_execute',{version:1,operation:'commerce.status',params:{},worldSessionId}],
          ['scene_commerce',{worldSessionId,request:{operation:'status'}}]
        ]){
          const outcome=await role.callTool({name,arguments:args}).catch(error=>({isError:true,message:error.message}));
          expect(outcome.isError).toBe(true);
        }
      }finally{await role.close();}
      expect((await call(client,'world_operation_execute',{version:1,operation:'commerce.status',params:{},worldSessionId})))
        .toMatchObject({ok:true,data:{value:{configured:false}}});
      for (let tick=0;tick<30;tick++) session.scene.step();
      const input={actor:'live_actor',position:[0,0,2]};
      const preview=await operate(client,'navigation.preview',input);
      expect(preview).toMatchObject({ok:true,data:{reachable:true,actor:'live_actor'}});
      expect(await operate(bob,'navigation.preview',input)).toMatchObject({ok:false,error:{code:'SESSION_NOT_FOUND'}});
      expect(await operate(client,'navigation.move',input,{requestId:randomUUID(),expectedRevision:physics.revision}))
        .toMatchObject({ok:false,error:{code:'REVISION_CONFLICT'}});
      expect(await operate(client,'navigation.move',input,{requestId:randomUUID()}))
        .toMatchObject({ok:false,error:{code:'REVISION_REQUIRED'}});
      const scope={requestId:randomUUID(),expectedRevision:preview.revision};
      const walking=await operate(client,'navigation.move',input,scope);
      expect(walking).toMatchObject({ok:true,data:{id:expect.stringMatching(/^job_/),status:'running'}});
      const jobId=walking.data.id;
      for(let tick=0;tick<600&&session.scene.getJob(jobId).status==='running';tick++){
        session.scene.step();
        if(tick%12===0)await yieldLoop();else await Promise.resolve();
      }
      expect(await operate(client,'task.status',{jobId}))
        .toMatchObject({ok:true,data:{status:'succeeded',result:{verification:{status:'verified'}}}});
      expect(await operate(client,'navigation.move',input,scope)).toEqual(walking);
      const captured=await call(client,'scene_prefab',{worldSessionId,request:{operation:'capture',name:'Bridge prefab',ids:['live_cup']}});
      expect(captured).toMatchObject({isError:false,value:{schema:'agentscape.prefab'}});
      const clone=await call(client,'scene_prefab',{worldSessionId,requestId:randomUUID(),request:{operation:'instantiate',prefab:captured.value,instanceId:'bridge_copy',transform:{position:[3,0,0]}}});
      expect(clone).toMatchObject({isError:false,mutation:'committed',appliedCount:1});
      expect(session.world.store.has('bridge_copy_live_cup')).toBe(true);
      expect((await call(bob,'scene_prefab',{worldSessionId,request:{operation:'capture',name:'Denied',ids:['live_cup']}})).code).toBe('SESSION_NOT_FOUND');
      const verified=await call(client,'scene_verify',{worldSessionId,criteria:[{id:'cup',kind:'object-exists',targetId:'live_cup'}]});
      expect(verified.verification.status).toBe('verified');
      expect((await call(bob,'scene_observe',{worldSessionId})).code).toBe('SESSION_NOT_FOUND');

      // Current-world replacement revokes the capability before stale MCP edits can land.
      session.world.events.emit('environment.replaced',{});
      await new Promise(resolve=>setTimeout(resolve,20));
      expect(page.snapshot().status).toBe('disconnected');
      expect(await operate(client,'physics.inspect',{id:'live_cup'}))
        .toMatchObject({ok:false,error:{code:'SESSION_NOT_FOUND'}});
      expect((await call(client,'scene_observe',{worldSessionId})).code).toBe('SESSION_NOT_FOUND');
    }finally{
      page.dispose();session.scene.close();session.world.dispose();
      await client.close().catch(()=>{});await bob.close().catch(()=>{});
      await app.close();await rm(root,{recursive:true,force:true});
    }
  },120000);
});

it('normalizes a published compiled asset ID before forwarding it to SceneFacade',async()=>{
  const forwarded=[];
  const client=new StudioLiveBridgeClient({
    scene:{observe:()=>({}),addModel:async model=>{forwarded.push(model);return {status:'succeeded'};},prepareAsset:async asset=>{forwarded.push(asset);return {status:'succeeded'};}},
    world:{events:{on:()=>()=>{}}},
    fetchImpl:async()=>({ok:true,json:async()=>({})})
  });
  try{
    const bytesBase64=Buffer.from([1,2,3]).toString('base64');
    await client.execute({method:'addModel',args:{model:{id:'fixture',asset:{kind:'compiled-code',id:'pa_abc123',bytesBase64}}}});
    expect(forwarded[0].asset.id).toBe('asset_abc123');
    expect(Array.from(forwarded[0].asset.bytes)).toEqual([1,2,3]);
    await client.execute({method:'addModel',args:{mode:'prepare',model:{asset:{kind:'compiled-code',id:'asset_existing',bytesBase64}}}});
    expect(forwarded[1].id).toBe('asset_existing');
  }finally{client.dispose();}
});

it('recovers a dispatched receipt after the caller deadline',async()=>{
 const bridge=new StudioLiveBridge({rpcTimeoutMs:15});
 try{
  const pair=bridge.pair('owner'),id=pair.worldSessionId;
  const {studioToken}=bridge.connect(pair.pairCode);
  const call=()=>bridge.call('owner',id,'edit',{}, {requestId:'move-1'});
  const first=call();
  const {request}=await bridge.poll(id,studioToken);
  await expect(first).rejects.toMatchObject({code:'STUDIO_RESULT_UNKNOWN'});
  bridge.reply(id,studioToken,{requestId:request.requestId,result:{revision:4}});
  await expect(call()).resolves.toEqual({revision:4});
  expect(bridge.ownerSession('owner',id).queue).toHaveLength(0);
 }finally{bridge.dispose();}
});

it('replays a completed browser edit after automatic transport reconnection',async()=>{
 const bridge=new StudioLiveBridge();
 const instance=randomUUID();
 const client=new StudioLiveBridgeClient({world:{events:{on:()=>()=>{}}},scene:{observe(){},addModel(){}}});
 const {createRequestWindow}=await import('../../application/scene/RequestWindow.js');
 client.receipts=createRequestWindow();
 client.execute=vi.fn(()=>({revision:1}));
 try {
  let runtimeId;
  client.post=async(_route,args)=>{runtimeId=args.runtimeId;return {};};
  client.session={};
  await client.syncWorld();
  const first=bridge.registerAuto(instance,'world',runtimeId);
  const call=s=>bridge.call('owner',s.worldSessionId,'edit',{x:1},{requestId:'edit-1'});
  const work=call(first);
  const poll=s=>bridge.poll(s.worldSessionId,s.studioToken);
  const {request}=await poll(first);
  await client.executeOnce(request);
  bridge.disconnect(first.worldSessionId);
  await expect(work).rejects.toMatchObject({code:'STUDIO_RESULT_UNKNOWN'});
  const second=bridge.registerAuto(instance,'world',runtimeId);
  const retry=call(second);
  const next=(await poll(second)).request;
  bridge.reply(second.worldSessionId,second.studioToken,{requestId:next.requestId,result:await client.executeOnce(next)});
  await expect(retry).resolves.toEqual({revision:1});
  client.world={};
  expect(()=>client.executeOnce(next)).toThrow('WORLD_RUNTIME_CHANGED');
  expect(client.execute).toHaveBeenCalledOnce();
 } finally {bridge.dispose();}
});

it('invalidates queued work and receipts across runtime instances with the same world name',async()=>{
 const bridge=new StudioLiveBridge();
 const {worldSessionId:id,studioToken:token}=bridge.registerAuto(randomUUID(),'same','runtime-a');
 try{
  const call=()=>bridge.call('owner',id,'edit',{}, {requestId:'key'});
  const a=call();
  const request=(await bridge.poll(id,token)).request;
  bridge.reply(id,token,{requestId:request.requestId,result:'a'});
  expect(await a).toBe('a');
  bridge.updateWorld(id,token,'same','runtime-b');
  const b=call();
  bridge.updateWorld(id,token,'same','runtime-c');
  await expect(b).rejects.toMatchObject({code:'WORLD_RUNTIME_CHANGED'});
  expect(bridge.ownerSession('owner',id).queue).toHaveLength(0);
 }finally{bridge.dispose();}
});

it('keeps an executing Studio connected beyond its heartbeat window',async()=>{
 vi.useFakeTimers();
 const bridge=new StudioLiveBridge({heartbeatMs:60000,rpcTimeoutMs:120000});
 const client=new StudioLiveBridgeClient({world:{events:{on:()=>()=>{}}},scene:{observe(){},addModel(){}}});
 try {
  const pair=bridge.pair('owner'),id=pair.worldSessionId;
  const conn=bridge.connect(pair.pairCode),token=conn.studioToken;
  const abort=new AbortController();
  client.session=conn;
  client.post=async(method,data)=>{
   if(method==='poll')return bridge.poll(id,token);
   if(method==='heartbeat')return bridge.heartbeat(id,token);
   if(method==='reply'){const answer=bridge.reply(id,token,data);abort.abort();return answer;}
  };
  client.executeOnce=async()=>{await new Promise(done=>setTimeout(done,60001));return {ok:true};};
  const work=bridge.call('owner',id,'edit',{}, {requestId:'long'});
  const loop=client.run(conn,abort.signal,conn.heartbeatMs);
  await vi.advanceTimersByTimeAsync(60001);
  await expect(work).resolves.toEqual({ok:true});
  await loop;
  expect(bridge.sessions.size).toBe(1);
 }finally{client.session=null;client.dispose();bridge.dispose();vi.useRealTimers();}
});

it('retires a connected session when an executing request never replies',async()=>{
  const bridge=new StudioLiveBridge({rpcTimeoutMs:10,recoveryMs:15});
  try {
    const {worldSessionId:id,pairCode}=bridge.pair('owner');
    const {studioToken}=bridge.connect(pairCode);
    const first=bridge.call('owner',id,'edit',{}, {requestId:'stalled'});
    await bridge.poll(id,studioToken);
    await expect(first).rejects.toMatchObject({code:'STUDIO_RESULT_UNKNOWN'});
    await new Promise(resolve=>setTimeout(resolve,35));
    expect(bridge.sessions.has(id)).toBe(false);
  } finally {bridge.dispose();}
});


it('does not keep an authenticated session advertising the wrong runtime after a failed world sync',async()=>{
 const client=new StudioLiveBridgeClient({world:{events:{on:()=>()=>{}}},scene:{observe(){},addModel(){}}});
 try{
  client.session={worldSessionId:'old',studioToken:'test'};
  client.abort=new AbortController();
  client.post=vi.fn(async route=>{
   if(route==='world-change')throw Object.assign(new Error('sync failed'),{code:'WORLD_SYNC_FAILED'});
   return {};
  });
  await expect(client.syncWorld()).rejects.toMatchObject({code:'WORLD_SYNC_FAILED'});
  expect(client.session).toBeNull();
  expect(client.snapshot()).toMatchObject({status:'disconnected',error:'WORLD_SYNC_FAILED'});
 }finally{client.dispose();}
});

it('binds full and paginated scene observations to the same running code revision',async()=>{
 const scene={observe:vi.fn(()=>({project:{entities:[]}})),addModel(){}};
 const world={events:{on:()=>()=>{}}};
 const client=new StudioLiveBridgeClient({scene,world});
 client.codeProjects={session:{scene},draft:{id:'code-world'},revision:3,runningRevision:3,runtimeId:'runtime-c'};
 try{
  const full=await client.execute({method:'observe',args:{}});
  const page=await client.execute({method:'observe',args:{limit:10}});
  expect(full.projectBinding).toEqual({projectId:'code-world',projectRevision:3,runningRevision:3,runtimeId:'runtime-c'});
  expect(page.projectBinding).toEqual(full.projectBinding);
  client.codeProjects.busy=true;
  await expect(client.execute({method:'observe',args:{}})).rejects.toMatchObject({code:'PROJECT_BUSY'});
 }finally{client.dispose();}
});
