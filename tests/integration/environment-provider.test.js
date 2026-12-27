import {it,expect,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import * as THREE from 'three';
import {AgentScape,EnvironmentPlugins,builtinEnvironmentPlugins} from '../../sdk/engine/src/index.ts';
import {WorldStorage,MemoryWorldBlocks,prepareWorld as prepareSlim} from '../../sdk/runtime/src/storage.js';
import {createBlankWorld} from '../../modules/world/content/blankWorld.js';
import {parseSceneProject,resolveSceneProject} from '../../application/scene/SceneProject.js';
import {canonicalAssetJson,assetDigest} from '../../modules/asset/model/AssetInputContracts.js';

const id='external-instrument-yard';
const definitions={
  2:{wall:[0,1,-2],half:[.3,1,2],color:0x96a89a},
  3:{wall:[0,1,2],half:[.3,1,2],color:0x778897}
};
const digest=version=>createHash('sha256').update(JSON.stringify(definitions[version])).digest('hex');
const reference=(version=2)=>({plugin:id,version,sha256:digest(version)});
const project=(version=2,layout=0)=>({schema:'agentscape.scene-project',schemaVersion:3,name:'Yard '+layout,
  environment:{type:'provider',id,version,sha256:digest(version)},objects:[
    {id:'observer',asset:'builtin://agent',level:'physical',transform:{position:[-4,0,layout-1]}},
    {id:'table_'+layout,asset:'builtin://table',level:'physical',transform:{position:[-6,0,layout+3]},
      interactionPoints:[{id:'desk',position:[0,0,1.3],forward:[0,0,-1]}]}
  ]});
const blocks=()=>new WorldStorage(new MemoryWorldBlocks());
function host(){
  const instances=[],plugins=builtinEnvironmentPlugins();
  for(const [v,definition] of Object.entries(definitions)){
    const version=Number(v);
    plugins.register(id,{version,sha256:digest(version),create:()=>{
      const environment=createBlankWorld({id});
      const wall=new THREE.Mesh(new THREE.BoxGeometry(...definition.half.map(n=>n*2)),new THREE.MeshStandardMaterial({color:definition.color}));
      wall.position.set(...definition.wall);environment.root.add(wall);
      environment.colliders.push({shape:'box',halfExtents:definition.half,translation:definition.wall});
      let sign=0;
      environment.snapshot=()=>({sign});
      environment.validateSnapshot=state=>{
        if(!Number.isInteger(state?.sign)||state.sign<0||state.sign>100)throw Error('INVALID_YARD_STATE');
      };
      environment.restore=state=>{environment.validateSnapshot(state);sign=state.sign;wall.material.color.setHex(definition.color+sign);};
      environment.dispose=vi.fn();
      instances.push({version,environment});
      return environment;
    }});
  }
  return {plugins,instances};
}
async function navigate(scene,position){
  const job=scene.interact({action:'navigate',actor:'observer',position});
  for(let i=0;i<3000&&scene.getJob(job.id).status==='running';i++){
    scene.step();if(i%12===0)await yieldTurn();else await Promise.resolve();
  }
  const done=await scene.waitJob(job.id);
  expect(done.result.verification.status).toBe('verified');
  expect(scene.inspectPhysics({id:'observer'}).position[0]).toBeCloseTo(position[0],0);
}
function expectSameObjects(actual,expected){
  expect(actual.map(({transform,...data})=>data)).toEqual(expected.map(({transform,...data})=>data));
  for(const [i,item] of actual.entries())for(const key of ['position','quaternion','scale'])
    item.transform[key].forEach((value,j)=>expect(value).toBeCloseTo(expected[i].transform[key][j],5));
}
const state=scene=>({revision:scene.getRevision(),objects:scene.snapshot().objects,assets:scene.snapshot().assets,
  provider:scene.snapshot().metadata.environmentProvider,environmentState:scene.snapshot().metadata.environmentState,
  history:scene.observe().history});
const legacyProject={schema:'agentscape.scene-project',schemaVersion:1,name:'Legacy',environment:{type:'builtin',id:'monument-hall'},objects:[]};

it('installs exact trusted versions independently, preserves state through package and streamed reopen, and keeps legacy locks unchanged',async()=>{
  const {plugins,instances}=host();
  const a=await AgentScape.open({project:project(),plugins}),b=await AgentScape.open({project:project(2,4),plugins});
  const legacy=await AgentScape.open({project:legacyProject,plugins});
  let restored,otherVersion;
  try{
    expect(instances).toHaveLength(2);
    expect(instances[0].environment.root).not.toBe(instances[1].environment.root);
    await navigate(a,[-2,0,3]);
    await navigate(b,[-2,0,5]);
    expect(a.inspectPhysics({id:'table_0'}).position).not.toEqual(b.inspectPhysics({id:'table_4'}).position);
    instances[0].environment.restore({sign:17});
    expect(b.snapshot().metadata.environmentState).toEqual({sign:0});
    const bundle=(await a.save()).value;
    expect(bundle.project.schemaVersion).toBe(3);
    expect(bundle.snapshot.schemaVersion).toBe(3);
    expect(bundle.snapshot.metadata.environmentProvider).toEqual(reference());
    expect(bundle.lock.builtins).toBe((await legacy.save()).value.lock.builtins);
    expect((await legacy.save()).value.project.schemaVersion).toBe(1);
    expect((await legacy.save()).value.snapshot.schemaVersion).toBe(1);
    restored=await AgentScape.open({bundle,plugins});
    expect(restored.snapshot().metadata.environmentState).toEqual({sign:17});
    expectSameObjects(restored.snapshot().objects,a.snapshot().objects);
    await b.importProject(bundle);
    expect(b.snapshot().metadata.environmentState).toEqual({sign:17});
    // A same-ID version upgrade is installed, but not a compatible project restore.
    otherVersion=await AgentScape.open({project:project(3,5),plugins});
    const before=state(otherVersion);
    await expect(otherVersion.importProject(bundle)).rejects.toThrow('ENVIRONMENT_MISMATCH');
    expect(state(otherVersion)).toEqual(before);
    await expect(otherVersion.restoreSnapshot(bundle.snapshot)).rejects.toMatchObject({code:'WORLD_ENVIRONMENT_MISMATCH'});
    expect(state(otherVersion)).toEqual(before);
    // A world archive is a full replacement, with exact environment dependency.
    const storage=blocks(),chunks=[];
    const root=(await a.exportWorld(storage,{write:bytes=>chunks.push(bytes.slice())})).value;
    const {data}=await storage.node(root);
    expect(data.environment).toEqual(reference());
    expect(data.header.metadata.environmentProvider).toEqual(reference());
    expect(data.header.schemaVersion).toBe(3);
    await expect(prepareSlim(storage,root)).rejects.toMatchObject({code:'WORLD_PLUGIN_UNAVAILABLE'});
    async function* stream(){yield* chunks;}
    expect((await otherVersion.importWorld(blocks(),stream())).status).toBe('succeeded');
    expect(otherVersion.snapshot().metadata.environmentProvider).toEqual(reference());
    expect(otherVersion.snapshot().metadata.environmentState).toEqual({sign:17});
    expectSameObjects(otherVersion.snapshot().objects,a.snapshot().objects);
    expect((await otherVersion.save()).value.project.environment).toEqual(bundle.project.environment);
    expect(a.snapshot().metadata.environmentState).toEqual({sign:17});
    await navigate(otherVersion,[-2,0,4]);
  }finally{otherVersion?.close();restored?.close();legacy.close();b.close();a.close();}
},60000);

it('rejects absent/mismatched provider versions and forged descriptor/state before live mutation or loading content',async()=>{
  const {plugins,instances}=host();
  const p=project();
  expect(()=>parseSceneProject({...p,schemaVersion:1})).toThrow('INVALID_DOCUMENT');
  expect(()=>parseSceneProject({...p,schemaVersion:2})).toThrow('INVALID_DOCUMENT');
  expect(()=>parseSceneProject({...p,environment:{...p.environment,source:'https://example.invalid'}})).toThrow('INVALID_DOCUMENT');
  const builtinHashes=new Map([['builtin://agent','a'.repeat(64)],['builtin://table','b'.repeat(64)]]);
  const dependencies=await resolveSceneProject(p,{plugins,builtins:builtinHashes});
  expect(dependencies.dependencies[0]).toEqual({ref:'provider://'+id+'@2',sha256:digest(2)});
  expect(instances).toHaveLength(0);
  await expect(AgentScape.open({project:p})).rejects.toMatchObject({code:'WORLD_PLUGIN_UNAVAILABLE'});
  await expect(AgentScape.open({project:{...p,environment:{...p.environment,version:99}},plugins})).rejects.toMatchObject({code:'WORLD_PLUGIN_VERSION_UNAVAILABLE'});
  await expect(AgentScape.open({project:{...p,environment:{...p.environment,sha256:'a'.repeat(64)}},plugins})).rejects.toMatchObject({code:'WORLD_PLUGIN_INTEGRITY_MISMATCH'});
  expect(instances).toHaveLength(0);
  const source=await AgentScape.open({project:p,plugins}),target=await AgentScape.open({project:legacyProject,plugins});
  try{
    const before=state(target),bundle=(await source.save()).value;
    await expect(AgentScape.open({bundle})).rejects.toMatchObject({code:'WORLD_PLUGIN_UNAVAILABLE'});
    expect(instances).toHaveLength(1);
    const storage=blocks(),root=(await source.exportWorld(storage)).value,{data}=await storage.node(root);
    const refs=[data.entities,data.assets].filter(Boolean);
    const wrongVersion=await storage.putNode('world',{...data,environment:{...data.environment,version:99}},refs);
    const wrongDigest=await storage.putNode('world',{...data,environment:{...data.environment,sha256:'a'.repeat(64)}},refs);
    const mismatch=await storage.putNode('world',{...data,environment:reference(3)},refs);
    const badState=await storage.putNode('world',{...data,header:{...data.header,metadata:{...data.header.metadata,environmentState:{sign:101}}}},refs);
    const missing=structuredClone(data);delete missing.header.metadata.environmentState;
    const missingState=await storage.putNode('world',missing,refs);
    for(const [candidate,code] of [[wrongVersion,'WORLD_PLUGIN_VERSION_UNAVAILABLE'],[wrongDigest,'WORLD_PLUGIN_INTEGRITY_MISMATCH'],[mismatch,'WORLD_ENVIRONMENT_MISMATCH']]){
      await expect(target.prepareWorld(storage,candidate)).rejects.toMatchObject({code});
      expect(state(target)).toEqual(before);
    }
    expect(instances).toHaveLength(1);
    await expect(target.prepareWorld(storage,badState)).rejects.toThrow('INVALID_YARD_STATE');
    expect(instances[1].environment.dispose).toHaveBeenCalledOnce();
    await expect(target.prepareWorld(storage,missingState)).rejects.toMatchObject({code:'WORLD_PLUGIN_STATE_MISSING'});
    expect(instances[2].environment.dispose).toHaveBeenCalledOnce();
    expect(state(target)).toEqual(before);
    // The content lock is not the authority: even a valid recomputed lock
    // cannot make a mismatched project/snapshot provider coherent.
    const forged=structuredClone(bundle);
    forged.snapshot.metadata.environmentProvider=reference(3);
    const {lock,...payload}=forged;delete payload.schema;delete payload.schemaVersion;
    forged.lock.content=await assetDigest(new TextEncoder().encode(canonicalAssetJson(payload)));
    await expect(AgentScape.open({bundle:forged,plugins})).rejects.toThrow('PROJECT_SNAPSHOT_MISMATCH');
    expect(instances).toHaveLength(3);
  }finally{target.close();source.close();}
},60000);

it.each([false,true])('rejects reuse of a bound provider instance/root instead of sharing or disposing the active world (%s)',async(sharedRootOnly)=>{
  const environment=createBlankWorld({id}),dispose=vi.spyOn(environment,'dispose');
  const plugins=new EnvironmentPlugins().register(id,{version:2,sha256:digest(2),create:()=>sharedRootOnly?{...environment}:environment});
  const scene=await AgentScape.open({project:project(),plugins});
  try{
    const before=state(scene);
    await expect(AgentScape.open({project:project(),plugins})).rejects.toMatchObject({code:'WORLD_PLUGIN_INSTANCE_REUSED'});
    expect(dispose).not.toHaveBeenCalled();
    expect(state(scene)).toEqual(before);
  }finally{scene.close();}
},30000);
