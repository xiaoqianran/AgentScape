import {it,expect} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
import {StudioLiveBridgeClient} from '../../apps/studio/bridge/StudioLiveBridgeClient.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';


it('uses opt-in asset carry on unrelated physical bodies and explicitly declared supports, never an owner command',async()=>{
  installHeadlessAssetIO();
  const root=await mkdtemp(path.join(tmpdir(),'agentscape-resident-carry-'));
  const token=randomBytes(32).toString('hex');
  let app,scene,page,owner,role;
  const connect=async(endpoint,credential)=>{
    const client=new Client({name:'resident-carry',version:'1'});
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoint),{requestInit:{headers:{Authorization:'Bearer '+credential}}}));
    return client;
  };
  const call=async(client,name,args={})=>{
    const r=await client.callTool({name,arguments:args}).catch(e=>({isError:true,content:[{text:JSON.stringify({code:'CLIENT_REJECTED',message:String(e)})}]}));
    const text=r.content[0].text;
    let data; try{data=JSON.parse(text);}catch{data={message:text};}
    return {isError:!!r.isError,...data};
  };
  const ok=async(client,name,args={})=>{
    const result=await call(client,name,args);
    expect(result.isError,JSON.stringify(result)).toBe(false);
    return result;
  };
  const step=async(n)=>{for(let i=0;i<n;i++){scene.step();if(i%12===0)await new Promise(r=>setTimeout(r,0));else await Promise.resolve();}};
  const finish=async job=>{
    for(let frame=0;frame<2500&&scene.getJob(job.id).status==='running';frame++)await step(1);
    expect(scene.getJob(job.id).status).not.toBe('running');
    return scene.waitJob(job.id);
  };
  try{
    app=await startServer({tokens:[{identity:'owner',token}],port:0,root,dataRoot:path.join(root,'assets'),codeExecution:{mode:'disabled'}});
    const base='http://127.0.0.1:'+app.port;
    scene=await openScene({assetModule:createAssetModule({volatile:true,gltfLoader:createHeadlessGLTFLoader()}),
      project:{schema:'agentscape.scene-project',schemaVersion:1,name:'Greenhouse lab',environment:{type:'builtin',id:'monument-hall'},
      objects:[{id:'gardener',asset:'builtin://agent',level:'physical',transform:{position:[0,0,4]}}]}});
    const world=managedHostWorld(scene);
    await step(24);
    page=new StudioLiveBridgeClient({world,scene,serverUrl:base,fetchImpl:(url,init)=>fetch(url,{...init,headers:{...init.headers,Origin:'http://127.0.0.1:5173'}})});
    owner=await connect(base+'/mcp',token);
    const pair=await ok(owner,'studio_pair_create');
    await page.connect(pair.pairCode);
    let worldSessionId=pair.worldSessionId;
    const draft=(type,size,body)=>({schema:'agentscape.mechanical-draft',schemaVersion:1,type,name:type,body,motions:[],
      components:[{id:'Core',shape:'box',position:[0,size[1]/2,0],size,color:'#789b83',collision:true}]});
    const wafer=draft('slate',[.24,.12,.18],'dynamic');
    wafer.simulation={schema:'agentscape.simulation-profile',schemaVersion:2,model:'thermal-network-v1',
      nodes:[{id:'root',partName:'$root',material:{name:'slate',densityKgM3:1000,specificHeatJkgK:1000,provenance:'authored'},
      thermal:{mass:{mode:'explicit',massKg:1},initialTemperatureK:273.15,heatPowerW:0,ambientTemperatureK:273.15,ambientConductanceWPerK:0,contactConductanceWPerK:0}}],links:[]};
    const tray=draft('plinth',[1,.5,.85],'fixed'), bare={...tray,type:'sealed',name:'sealed'};
    const other=draft('shuttle',[.16,.19,.21],'dynamic');
    tray.surfaces=[{id:'deck',localPosition:[0,.5,0],size:[.98,.83]}];
    const add=(id,asset,position)=>ok(owner,'scene_add_model',{worldSessionId,requestId:randomUUID(),model:{id,asset,position,level:'physical'}});
    await add('sample',wafer,[-.85,.02,0]);await add('other',other,[-2.05,.02,.5]);
    await add('rack',tray,[.85,0,.1]);await add('bare',bare,[-2,0,-1.8]);await step(72);
    const grant=async(caps)=>{const g=await ok(owner,'studio_actor_grant',{worldSessionId,actorId:'gardener',capabilities:caps});role=await connect(base+g.endpoint,g.token);return g;};
    const revoke=async g=>{await ok(owner,'studio_actor_revoke',{grantId:g.grantId});await role.close();role=null;};
    const act=(who,interaction)=>call(who,'scene_interact',{requestId:randomUUID(),interaction});
    const observe=()=>ok(role,'scene_perception');
    const hints=(report,id)=>report.observations.find(o=>o.id===id)?.actionHints.filter(h=>h.roleCapability==='asset-carry')??[];
    const resetView=async()=>{
      await observe();const job=await act(role,{action:'navigate_route',positions:[[0,0,5.3],[0,0,4]]});
      expect(job.isError,JSON.stringify(job)).toBe(false);const full=await finish(job);expect(full.status,JSON.stringify(full)).toBe('succeeded');
    };
    const pickup={action:'pickup',target:'sample'},place={action:'place',target:'rack',surfaceId:'deck'};
    const legacy=await grant([]);expect(hints(await observe(),'sample')).toEqual([]);
    expect(await act(role,pickup)).toMatchObject({isError:true,code:'ROLE_TARGET_UNAVAILABLE'});await revoke(legacy);
    let g=await grant(['asset-carry']);let o=await observe();
    const {tools}=await role.listTools();
    expect(tools.find(t=>t.name==='scene_interact').description).toMatch(/pickup and place attempt their own approach/i);
    // The navmesh projects this elevated request to the floor; no verified arrival.
    const above=await act(role,{action:'navigate',position:[o.origin[0],o.origin[1]+.75,o.origin[2]]});
    expect(above.isError).toBe(false);
    const projected=await finish(above);
    expect(projected.result.value).toMatchObject({status:'projected',targetReached:false,reason:'REQUESTED_TARGET_NOT_REACHED'});
    expect(await ok(role,'scene_job',{jobId:above.id})).toEqual({isError:false,id:above.id,status:'failed',verification:'unverified',reason:'REQUESTED_TARGET_NOT_REACHED',navigationFailureStage:'arrival'});
    o=await observe();
    expect(hints(o,'sample')).toEqual([{name:'pickup',source:'asset',roleCapability:'asset-carry'}]);
    expect(hints(o,'other'),JSON.stringify(o)).toHaveLength(1);expect(hints(o,'rack')[0].surfaceIds).toEqual(['deck']);
    expect(hints(o,'bare')).toEqual([]);expect(o).not.toHaveProperty('touch');
    expect(await act(role,{...place,target:'bare'})).toMatchObject({isError:true,code:'ROLE_TARGET_UNAVAILABLE'});
    expect(await act(role,{...place,surfaceId:'invented'})).toMatchObject({isError:true,code:'ROLE_TARGET_UNAVAILABLE'});
    // Same asset + same public object ID != same observed incarnation.
    await ok(owner,'scene_apply',{worldSessionId,requestId:randomUUID(),operations:[{type:'remove',id:'sample'}]});
    await add('sample',wafer,[-.85,.02,0]);await step(45);
    expect(await act(role,pickup)).toMatchObject({isError:true,code:'ROLE_TARGET_UNAVAILABLE'});
    // Revocation before a long approach must cancel the actual in-flight job, not just hide it.
    await observe();
    const pending=await act(role,pickup);expect(pending.status).toBe('running');
    await revoke(g);expect((await finish(pending)).status).toBe('cancelled');
    expect(world.interactions.heldByAgent('gardener')).toBeFalsy();g=await grant(['asset-carry']);
    const checked=async(input)=>{
      const observed=await observe();
      expect(hints(observed,input.target),JSON.stringify(observed)).toEqual(expect.arrayContaining([expect.objectContaining({name:input.action})]));
      const job=await act(role,input);expect(job.isError,JSON.stringify(job)).toBe(false);
      const full=await finish(job);expect(full.status,JSON.stringify(full)).toBe('succeeded');
      expect((await ok(role,'scene_job',{jobId:job.id})).verification).toBe('verified');return full;
    };
    await checked(pickup);expect(world.interactions.heldByAgent('gardener')).toBe('sample');
    expect((await observe()).touch).toEqual({heldTemperatureC:0});
    await resetView();
    // Occupy the actual contact area; never count a geometry-only or blocked transfer.
    await add('cover',draft('cover',[1.12,.28,.99],'fixed'),[.85,.5,.1]);await step(24);
    expect(hints(await observe(),'rack')[0]?.surfaceIds).toEqual(['deck']);
    const obstructed=await act(role,place);expect(obstructed.isError).toBe(false);
    const blocked=await finish(obstructed);expect(blocked.status).toBe('failed');
    expect((await ok(role,'scene_job',{jobId:blocked.id})).verification).toBe('unverified');
    expect(world.interactions.heldByAgent('gardener')).toBe('sample');
    await ok(owner,'scene_apply',{worldSessionId,requestId:randomUUID(),operations:[{type:'remove',id:'cover'}]});
    const done=await checked(place);expect(done.result.value).toMatchObject({settled:true,supportVerified:true,physicsVerified:true});
    expect(done.result.value.support.contactVerified).toBe(true);expect((await observe()).touch).toBeUndefined();
    const placementProof=[{id:'fresh',kind:'interaction-verified',targetId:'rack',capability:'PLACE',source:'managed-physics'}];
    expect(scene.verify(placementProof).verification.status).toBe('verified');
    expect(await ok(role,'scene_job',{jobId:done.id})).toMatchObject({physicsVerified:true,evidenceKind:'solver-contact+spatial-geometry'});
    const snapshot=JSON.parse(JSON.stringify((await scene.save()).value)),pose=world.physics.getPosition('sample');
    await resetView();await checked({action:'pickup',target:'other'});expect((await observe()).touch).toBeUndefined();
    await ok(owner,'scene_apply',{worldSessionId,requestId:randomUUID(),operations:[{type:'remove',id:'sample'}]});
    await add('sample',wafer,[-.85,.02,0]);
    expect(scene.verify(placementProof).verification.status).toBe('unverified');
    // New scene, new identity grant, no old receipts or authority.
    await page.disconnect();scene.close();
    scene=await openScenePackage(snapshot,{assetModule:createAssetModule({volatile:true,gltfLoader:createHeadlessGLTFLoader()})});
    const restored=managedHostWorld(scene);
    expect(scene.verify(placementProof).verification.status).toBe('unverified');
    expect(restored.thermal.readState('sample').temperatureK).toBe(273.15);
    expect(restored.physics.getPosition('sample')).toEqual(pose.map(v=>expect.closeTo(v,4)));
    expect((await call(role,'scene_perception')).isError).toBe(true);
    await role.close();role=null;
    page=new StudioLiveBridgeClient({world:restored,scene,serverUrl:base,fetchImpl:(url,init)=>fetch(url,{...init,headers:{...init.headers,Origin:'http://127.0.0.1:5173'}})});
    const fresh=await ok(owner,'studio_pair_create');await page.connect(fresh.pairCode);worldSessionId=fresh.worldSessionId;
    g=await grant(['asset-carry']);expect((await observe()).actorId).toBe('gardener');
    expect(await call(role,'scene_job',{jobId:done.id})).toMatchObject({isError:true,code:'ROLE_JOB_UNAVAILABLE'});await revoke(g);
  }finally{
    await role?.close();await owner?.close();await page?.disconnect();
    scene?.close();await app?.close();await rm(root,{recursive:true,force:true});
  }
},60000);
