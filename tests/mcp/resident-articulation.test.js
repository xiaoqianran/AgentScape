import {it,expect} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
import {StudioLiveBridgeClient} from '../../apps/studio/bridge/StudioLiveBridgeClient.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';

import {shade,valve,stop} from '../../examples/evolution/greenhouseMechanisms.mjs';
const roleScope=['asset-articulation'];

it('discovers two authored physical mechanisms through a real role HTTP MCP session, uses joint evidence and fails closed',async()=>{
  installHeadlessAssetIO();
  const root=await mkdtemp(path.join(tmpdir(),'agentscape-resident-articulation-'));
  const token=randomBytes(32).toString('hex');
  let app,scene,page,owner,role,restricted;
  const connect=async(endpoint,credential)=>{
    const client=new Client({name:'resident-articulation',version:'1'});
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
  const request=(target,name,partName)=>({action:'invoke',target,name,partName,args:{}});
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
    const worldSessionId=pair.worldSessionId;
    const place=async(id,asset,position)=>{
      const result=await ok(owner,'scene_add_model',{worldSessionId,requestId:randomUUID(),model:{id,asset,position,level:'interactive'}});
      console.log('AUTHORED_DEVICE',id,result.admission?.status,JSON.stringify(result.admission?.layers?.runtime));
      return result;
    };
    await place('shade',shade,[-1.2,0,0]);
    await place('valve',valve,[1.2,0,0]);
    await step(30);

    // Existing grants remain least-privilege; before any mutation they discover no asset actions.
    const deniedGrant=await ok(owner,'studio_actor_grant',{worldSessionId,actorId:'gardener'});
    restricted=await connect(base+deniedGrant.endpoint,deniedGrant.token);
    const hidden=await ok(restricted,'scene_perception');
    expect(hidden.observations.some(o=>o.actionHints.some(h=>h.roleCapability==='asset-articulation'))).toBe(false);
    expect((await call(restricted,'scene_interact',{requestId:randomUUID(),interaction:request('shade','open','shade_track')})).isError).toBe(true);
    await restricted.close();restricted=null;
    await ok(owner,'studio_actor_revoke',{grantId:deniedGrant.grantId});

    const grant=await ok(owner,'studio_actor_grant',{worldSessionId,actorId:'gardener',capabilities:roleScope});
    role=await connect(base+grant.endpoint,grant.token);
    const tools=(await role.listTools()).tools.map(t=>t.name).sort();
    expect(tools).toEqual(['scene_cancel','scene_interact','scene_job','scene_perception']);
    const seen=await ok(role,'scene_perception');
    console.log('VISIBLE_DEVICES',JSON.stringify(seen.observations.map(o=>({id:o.id,hints:o.actionHints}))));
    const first=seen.observations.find(o=>o.id==='shade');
    const second=seen.observations.find(o=>o.id==='valve');
    for(const [item,partName] of [[first,'shade_track'],[second,'valve_handle']])
      expect(item?.actionHints).toEqual(expect.arrayContaining([expect.objectContaining({source:'asset',name:'open',partName,roleCapability:'asset-articulation'})]));
    expect(first.actionHints.every(h=>!Object.hasOwn(h,'assetId'))).toBe(true); // grant-internal binding
    expect((await call(role,'scene_interact',{requestId:randomUUID(),interaction:{...request('shade','open','shade_track'),actor:'other'}})).isError).toBe(true);
    expect((await call(role,'scene_interact',{requestId:randomUUID(),interaction:request('shade','open','not-a-part')})).isError).toBe(true);
    expect(world.physics.getArticulationState('shade','shade_track').coordinate).toBeCloseTo(0,1);
    const start=async interaction=>{
      const requestId=randomUUID();const args={requestId,interaction};
      const job=await ok(role,'scene_interact',args);
      expect(await ok(role,'scene_interact',args)).toEqual(job);
      expect((await call(role,'scene_interact',{requestId,interaction:{...interaction,name:'different'}})).isError).toBe(true);
      expect(job.status).toBe('running');
      return job;
    };
    const physical=async(target,name,partName,coordinate)=>{
      const job=await start(request(target,name,partName)),full=await finish(job);
      console.log('ARTICULATION_JOB',target,name,full.status,full.result?.value?.coordinate,full.result?.value?.reason);
      expect(full.status,JSON.stringify(full)).toBe('succeeded');
      expect(full.result.outcome.physicsVerified).toBe(true);
      expect(full.result.value).toMatchObject({target:coordinate,targetReached:true,settled:true,evidenceKind:'joint-motor'});
      expect(full.result.value.error).toBeLessThanOrEqual(full.result.value.tolerance);
      expect(world.physics.getArticulationState(target,partName).coordinate).toBeCloseTo(full.result.value.coordinate,6);
      expect(await ok(role,'scene_job',{jobId:job.id})).toEqual({isError:false,id:job.id,status:'succeeded',verification:'verified',physicsVerified:true});
    };
    // A successful previous observation is not authority after the actor turns away.
    await ok(owner,'scene_apply',{worldSessionId,requestId:randomUUID(),operations:[{type:'setTransform',id:'gardener',transform:{position:[0,0,4],quaternion:[0,1,0,0]}}]});
    await step(12);
    const stale=await call(role,'scene_interact',{requestId:randomUUID(),interaction:request('shade','open','shade_track')});
    expect(stale).toMatchObject({isError:true,code:'ROLE_TARGET_UNAVAILABLE'});
    expect(world.physics.getArticulationState('shade','shade_track').coordinate).toBeCloseTo(0,1);
    // Reposition the gardener between independent device trials using the owner,
    // not an actor teleport; resident must obtain a fresh real observation.
    const reset=async()=>{
      await ok(owner,'scene_apply',{worldSessionId,requestId:randomUUID(),operations:[{type:'setTransform',id:'gardener',transform:{position:[0,0,4],quaternion:[0,0,0,1]}}]});
      await step(12);
      return ok(role,'scene_perception');
    };
    await reset();
    await physical('shade','open','shade_track',.6);
    await reset();
    await physical('valve','open','valve_handle',1.35);
    await reset();
    await physical('shade','close','shade_track',0);
    await place('physical_stop',stop,[-1.2,0,0]);
    await reset();
    const blocked=await start(request('shade','open','shade_track'));
    const full=await finish(blocked);
    console.log('BLOCKED_SHADE',full.status,full.result?.value?.reason,full.result?.value?.coordinate,full.result?.diagnostics);
    expect(full.status,JSON.stringify(full)).toBe('failed');
    expect(full.result.value).toMatchObject({reason:'STALL',targetReached:false,settled:false,physicsVerified:false});
    expect(full.result.value.attribution.contactEvidence.some(contact=>contact.source.objectId==='shade'&&contact.source.partName==='shade_track'&&contact.target.objectId==='physical_stop'&&contact.evidenceKind==='solver-contact')).toBe(true);
    expect(scene.verify([{id:'fresh_open',kind:'interaction-verified',targetId:'shade',capability:'OPEN',source:'physical-articulation',partName:'shade_track'}]).verification.status).toBe('unverified');
    const receipt=await ok(role,'scene_job',{jobId:blocked.id});
    expect(receipt).toMatchObject({status:'failed',verification:'unverified',physicsVerified:false});
    expect(world.physics.getArticulationState('shade','shade_track').coordinate).toBeLessThan(.5);
    expect(receipt).not.toHaveProperty('value');
    await ok(owner,'studio_actor_revoke',{grantId:grant.grantId});
    expect((await call(role,'scene_interact',{requestId:randomUUID(),interaction:request('shade','close','shade_track')})).isError).toBe(true);
  }finally{
    await role?.close();await restricted?.close();await owner?.close();await page?.disconnect();
    scene?.close();await app?.close();await rm(root,{recursive:true,force:true});
  }
},60000);
