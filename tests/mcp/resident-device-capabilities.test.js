import {expect,it} from 'vitest';
import * as THREE from 'three';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
import {StudioLiveBridgeClient} from '../../apps/studio/bridge/StudioLiveBridgeClient.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {mountScenePianoKeys} from '../../application/scene/ScenePiano.js';
import {mountSceneLampSwitch} from '../../application/scene/SceneLamp.js';
import {getGrandPianoGeometry} from '../../modules/rendering/geometry/GrandPiano.js';

const model=(id,asset,position)=>({id,asset:'builtin://'+asset,level:'physical',transform:{position}});
const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Native device bench',
  environment:{type:'builtin',id:'monument-hall'},objects:[
    model('keys','grand_piano',[0,0,0]), model('lamp','desk_lamp',[1.1,0,.65]),
    model('forged','desk_lamp',[-1.1,0,.65]), model('performer','agent',[0,0,1.5])
  ]};
const note={action:'invoke',target:'keys',name:'press_key',args:{midi:60,velocity:.7}};
const power=on=>({action:'invoke',target:'lamp',name:'set_power',args:{on}});

it('uses host-bound native key and lamp providers over the same real role MCP tools without exposing arbitrary Project callbacks',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'agentscape-trusted-device-'));
  const token=randomBytes(32).toString('hex');
  let app,scene,page,piano,lamp,owner,role,restricted,visitor;
  const connect=async(endpoint,credential)=>{
    const c=new Client({name:'trusted-device-test',version:'1'});
    await c.connect(new StreamableHTTPClientTransport(new URL(endpoint),{requestInit:{headers:{Authorization:'Bearer '+credential}}}));
    return c;
  };
  const call=async(c,name,args={})=>{
    const r=await c.callTool({name,arguments:args}).catch(e=>({isError:true,content:[{text:JSON.stringify({message:String(e)})}]}));
    let data;try{data=JSON.parse(r.content[0].text);}catch{data={message:r.content[0].text};}
    return {isError:!!r.isError,...data};
  };
  const ok=async(c,name,args={})=>{
    const result=await call(c,name,args);
    expect(result.isError,JSON.stringify(result)).toBe(false);return result;
  };
  const step=async(n=24)=>{for(let i=0;i<n;i++){scene.step();await Promise.resolve();}};
  const intent=(interaction,requestId=randomUUID())=>({requestId,interaction});
  const find= (view,id)=>view.observations.find(o=>o.id===id);
  const hint=(view,id,name)=>find(view,id)?.actionHints.find(h=>h.name===name&&h.roleCapability==='trusted-device');
  try{
    app=await startServer({tokens:[{identity:'owner',token}],port:0,root,dataRoot:path.join(root,'assets'),codeExecution:{mode:'disabled'}});
    const base='http://127.0.0.1:'+app.port;
    scene=await openScene({project});
    await step(36);
    const world=managedHostWorld(scene);
    expect(scene.registerHostAction).toBeUndefined();
    expect(world.projectCapabilities.registerHostAction).toBeUndefined();
    piano=mountScenePianoKeys(scene,{id:'keys',actorId:'performer'});
    lamp=mountSceneLampSwitch(scene,{id:'lamp',actorId:'performer'});
    const geometry=getGrandPianoGeometry(world.store.get('keys').object);
    const tip=geometry.keys.get(60).tip,rest=tip.getWorldPosition(new THREE.Vector3()).y;
    const lampRoot=world.store.get('lamp').object;
    const light=()=>lampRoot.getObjectByName('DeskLampLight');
    const shade=lampRoot.getObjectByName('DeskLampShade');
    let arbitraryCalls=0;
    scene.registerEntity({id:'forged',attachTo:'runtime',read:()=>({secret:'owner-only sentinel'})});
    const untrusted={target:'forged',name:'set_power',parameters:{type:'object',properties:{on:{type:'boolean'}},required:['on'],additionalProperties:false},
      available:()=>true,execute:()=>{arbitraryCalls++;},verify:()=>({verified:true,kind:'device-state',physicsVerified:false}),
      hostAdmission:{policyId:'lamp-power',actorId:'performer',bindingId:randomUUID()},policyId:'lamp-power'};
    expect(()=>scene.registerAction({...untrusted,actorAccess:'visible'})).toThrow('PROJECT_ACTOR_ACCESS_INVALID');
    scene.registerAction(untrusted); // hostAdmission-like fields are not authority.
    const fakeAction=world.projectCapabilities.entities.get('forged').actions.get('set_power');
    fakeAction.hostAdmission={policyId:'lamp-power',bindingId:randomUUID(),actorId:'performer',
      record:world.store.get('forged'),actorRecord:world.store.get('performer')};
    expect(world.projectCapabilities.residentDeviceHints('forged','performer')).toEqual([]);
    const nativeAction=world.projectCapabilities.entities.get('lamp').actions.get('set_power');
    expect(Object.isFrozen(nativeAction)).toBe(true);
    expect(()=>{nativeAction.execute=untrusted.execute;}).toThrow(TypeError);
    expect(()=>scene.interactActor({...note,source:'project',actor:'performer'})).toThrow('ACTION_UNSUPPORTED');

    page=new StudioLiveBridgeClient({world,scene,serverUrl:base,fetchImpl:(url,init)=>fetch(url,{...init,headers:{...init.headers,Origin:'http://127.0.0.1:5173'}})});
    owner=await connect(base+'/mcp',token);
    const pair=await ok(owner,'studio_pair_create');
    await page.connect(pair.pairCode);
    const worldSessionId=pair.worldSessionId;
    const grant=await ok(owner,'studio_actor_grant',{worldSessionId,actorId:'performer'});
    restricted=await connect(base+grant.endpoint,grant.token);
    const omitted=await ok(restricted,'scene_perception');
    expect(omitted.observations.flatMap(o=>o.actionHints).some(h=>h.roleCapability==='trusted-device')).toBe(false);
    expect((await call(restricted,'scene_interact',intent(note))).isError).toBe(true);
    await restricted.close();restricted=null;
    await ok(owner,'studio_actor_revoke',{grantId:grant.grantId});

    const scoped=await ok(owner,'studio_actor_grant',{worldSessionId,actorId:'performer',capabilities:['asset-articulation','trusted-device']});
    role=await connect(base+scoped.endpoint,scoped.token);
    expect((await role.listTools()).tools.map(t=>t.name).sort()).toEqual(['scene_cancel','scene_interact','scene_job','scene_perception']);
    let seen=await ok(role,'scene_perception');
    console.log('TRUSTED_DEVICES_OBSERVED',JSON.stringify(seen.observations.map(o=>({id:o.id,hints:o.actionHints}))));
    expect(hint(seen,'keys','press_key')).toMatchObject({available:true,parameters:{additionalProperties:false,properties:{midi:{minimum:21,maximum:108},velocity:{minimum:0,maximum:1}}}});
    expect(hint(seen,'lamp','set_power')).toMatchObject({available:true,parameters:{additionalProperties:false,properties:{on:{type:'boolean'}}}});
    expect(find(seen,'forged')).toBeTruthy();
    expect(hint(seen,'forged','set_power')).toBeUndefined();
    const serialized=JSON.stringify(seen);
    for(const privateText of ['owner-only sentinel','bindingId','assetId','policyId'])expect(serialized).not.toContain(privateText);

    const reject=async interaction=>expect((await call(role,'scene_interact',intent(interaction))).isError).toBe(true);
    await reject({...power(true),target:'forged'});
    await reject({...note,actor:'other'});
    await reject({...note,args:{midi:60,velocity:.7,filename:'private.txt'}});
    await reject({...note,args:{midi:120,velocity:.7}});
    await reject({...note,args:{midi:60,velocity:true}});
    await reject({...note,args:{midi:60,velocity:'0.7'}});
    await reject({...power(true),args:{on:1}});
    await reject({...power(true),name:'private_display_input'});
    await reject({...power(true),source:'project'});
    await reject({...power(true),expectedDeviceBinding:randomUUID()});
    expect(arbitraryCalls).toBe(0);expect(piano.read().lastPress).toBeNull();expect(lamp.read().on).toBe(false);

    const moveActor=async(position,quaternion=[0,0,0,1])=>{
      await ok(owner,'scene_apply',{worldSessionId,requestId:randomUUID(),operations:[{type:'setTransform',id:'performer',transform:{position,quaternion}}]});
      await step(18);
    };
    await moveActor([0,0,4]);
    seen=await ok(role,'scene_perception');
    expect(hint(seen,'keys','press_key')?.available).toBe(false);
    expect((await call(role,'scene_interact',intent(note))).code).toBe('ROLE_ACTION_UNAVAILABLE');
    expect(piano.read().lastPress).toBeNull();

    await moveActor([0,0,1.5]);
    seen=await ok(role,'scene_perception');
    expect(hint(seen,'keys','press_key').available).toBe(true);
    // Visibility is rechecked after the last observation, not inferred from a hint.
    await moveActor([0,0,1.5],[0,1,0,0]);
    expect(await call(role,'scene_interact',intent(note))).toMatchObject({isError:true,code:'ROLE_TARGET_UNAVAILABLE'});
    expect(piano.read().lastPress).toBeNull();
    await moveActor([0,0,1.5]);
    await ok(role,'scene_perception');

    const keyRevision=scene.getRevision(),keyRequest=intent(note),job=await ok(role,'scene_interact',keyRequest);
    expect(await ok(role,'scene_interact',keyRequest)).toEqual(job);
    expect(await call(role,'scene_interact',{...keyRequest,interaction:{...note,args:{midi:61,velocity:.7}}})).toMatchObject({isError:true,code:'IDEMPOTENCY_CONFLICT'});
    expect(job.status).toBe('running');
    await step(5);
    const travel=rest-tip.getWorldPosition(new THREE.Vector3()).y;
    expect(travel).toBeGreaterThan(.006);
    await step();
    const keyReceipt=await ok(role,'scene_job',{jobId:job.id});
    expect(keyReceipt).toEqual({isError:false,id:job.id,status:'succeeded',verification:'verified',physicsVerified:false,evidenceKind:'entity-key-travel'});
    expect(Math.abs(rest-tip.getWorldPosition(new THREE.Vector3()).y)).toBeLessThan(1e-6);
    expect(piano.read().lastPress).toMatchObject({midi:60,timbre:'silent',released:true});
    expect(scene.getRevision()).toBe(keyRevision+1);
    console.log('KEY_TRAVEL',travel,keyReceipt);

    seen=await ok(role,'scene_perception');expect(hint(seen,'lamp','set_power').available).toBe(true);
    // Even identical geometry/name is a different provider binding after remount.
    lamp.dispose();lamp=mountSceneLampSwitch(scene,{id:'lamp',actorId:'performer'});
    expect(await call(role,'scene_interact',intent(power(true)))).toMatchObject({isError:true,code:'ROLE_TARGET_UNAVAILABLE'});
    expect(light().visible).toBe(false);
    for(const on of [true,false]){
      await ok(role,'scene_perception');
      const revision=scene.getRevision(),request=intent(power(on)),pending=await ok(role,'scene_interact',request);
      expect(await ok(role,'scene_interact',request)).toEqual(pending);
      const receipt=await ok(role,'scene_job',{jobId:pending.id});
      expect(receipt).toEqual({isError:false,id:pending.id,status:'succeeded',verification:'verified',physicsVerified:false,evidenceKind:'device-state'});
      expect(light()).toMatchObject({isPointLight:true,visible:on,intensity:on?4:0});
      expect(shade.material.emissiveIntensity).toBe(on?1:0);
      expect(world.store.get('forged').object.getObjectByName('DeskLampLight')).toBeUndefined();
      expect(lamp.read()).toEqual({on,lightIntensity:on?4:0,emissiveIntensity:on?1:0});
      expect(scene.getRevision()).toBe(revision+1);
      console.log('LAMP_POWER',on,lamp.read(),receipt);
    }
    expect(arbitraryCalls).toBe(0);
    expect((await ok(role,'scene_perception')).observations.some(o=>o.actionHints.some(h=>h.name==='private_display_input'))).toBe(false);

    // An independently granted actor sees the object, but cannot use a provider
    // bound to the original resident or query that role's previous receipts.
    await ok(owner,'scene_add_model',{worldSessionId,requestId:randomUUID(),model:{
      id:'visitor',asset:'builtin://agent',level:'physical',position:[2,0,2.8]}});
    await step(18);
    const otherGrant=await ok(owner,'studio_actor_grant',{worldSessionId,actorId:'visitor',capabilities:['trusted-device']});
    visitor=await connect(base+otherGrant.endpoint,otherGrant.token);
    const otherSeen=await ok(visitor,'scene_perception');
    expect(find(otherSeen,'lamp')).toBeTruthy();
    expect(hint(otherSeen,'lamp','set_power')).toBeUndefined();
    expect(await call(visitor,'scene_interact',intent(power(true)))).toMatchObject({isError:true,code:'ROLE_TARGET_UNAVAILABLE'});
    expect(await call(visitor,'scene_job',{jobId:job.id})).toMatchObject({isError:true,code:'ROLE_JOB_UNAVAILABLE'});
    expect(light().visible).toBe(false);

    // A new actor record using the same ID does not inherit native bindings.
    await ok(owner,'scene_apply',{worldSessionId,requestId:randomUUID(),operations:[{type:'remove',id:'performer'}]});
    await ok(owner,'scene_add_model',{worldSessionId,requestId:randomUUID(),model:{
      id:'performer',asset:'builtin://agent',level:'physical',position:[0,0,1.5]}});
    await step(18);
    const replacementSeen=await ok(role,'scene_perception');
    expect(find(replacementSeen,'keys')).toBeTruthy();
    expect(hint(replacementSeen,'keys','press_key')).toBeUndefined();
    expect(await call(role,'scene_interact',intent(note))).toMatchObject({isError:true,code:'ROLE_TARGET_UNAVAILABLE'});
    expect(piano.read().lastPress.revision).toBe(1);
  }finally{
    await visitor?.close();await role?.close();await restricted?.close();await owner?.close();await page?.disconnect();
    lamp?.dispose();piano?.dispose();scene?.close();await app?.close();await rm(root,{recursive:true,force:true});
  }
},30000);
