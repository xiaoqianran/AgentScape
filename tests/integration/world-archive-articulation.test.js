import {it,expect} from 'vitest';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {createSession} from '../../application/createSession.js';
import {createBlankWorld} from '../../modules/world/content/blankWorld.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {WorldStorage,MemoryWorldBlocks,prepareWorld as prepareSlim} from '../../sdk/runtime/src/storage.js';
import {prepareWorld as prepareInternal} from '../../application/scene/WorldPreparation.js';
import {builtinEnvironmentPlugins} from '../../application/scene/WorldIO.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {assetAdmission} from '../../modules/asset/model/admission.js';
import {observatoryDraft} from '../../examples/evolution/observatoryInstrument.mjs';

const assets=()=>createAssetModule({volatile:true,manifestStore:null,libraryStore:null,gltfLoader:createHeadlessGLTFLoader()});
const blocks=()=>new WorldStorage(new MemoryWorldBlocks());
const fixture=async(environmentFactory=createBlankWorld)=>{
  const f=createSession(null,{environmentFactory,assetModule:assets()});
  await f.world.init();
  return f;
};
const close=f=>{f.scene.close();f.world.dispose();};
const loader=()=>({gltfLoader:createHeadlessGLTFLoader()});
function externalGLB(){
  const json=JSON.stringify({asset:{version:'2.0'},buffers:[{byteLength:4,uri:'https://example.invalid/never-fetch.bin'}]});
  const payload=new TextEncoder().encode(json.padEnd(Math.ceil(json.length/4)*4,' '));
  const bytes=new Uint8Array(20+payload.length),view=new DataView(bytes.buffer);
  [0x46546c67,2,bytes.length,payload.length,0x4e4f534a].forEach((value,i)=>view.setUint32(i*4,value,true));
  bytes.set(payload,20);return bytes;
}
async function physical(scene,name){
  const created=scene.interact({action:'invoke',actor:'observer',target:'dial',source:'asset',name,partName:'azimuth_pointer',args:{}});
  for(let i=0;i<12000&&scene.getJob(created.id).status==='running';i++){
    scene.step();if(i%12===0)await yieldTurn();else await Promise.resolve();
  }
  const job=await scene.waitJob(created.id);
  expect(job.result.outcome,JSON.stringify(job.result)).toMatchObject({verified:true,physicsVerified:true});
  for(let i=0;i<30;i++)scene.step();
  return job;
}
async function exportOpened(f,storage,chunks){
  await f.scene.addModel({id:'observer',asset:'builtin://agent',position:[0,0,0]});
  await f.scene.addModel({id:'dial',asset:observatoryDraft,position:[0,0,-4]});
  await physical(f.scene,'open');
  const report=f.scene.inspect('dial').actions.find(action=>action.action==='open');
  expect(report.state.coordinate).toBeGreaterThan(1.2);
  const result=await f.scene.exportWorld(storage,chunks?{write:bytes=>chunks.push(bytes.slice())}:undefined);
  expect(result.status).toBe('succeeded');
  return result.value;
}
async function repackage(storage,root,modify){
  const {data}=await storage.node(root),entries=[];
  for await(const page of storage.pages(data.assets,'assets'))entries.push(...page);
  const entry=entries.find(asset=>asset.definition);
  const replacement=await modify(structuredClone(entry));
  const ref=await storage.writePages('assets',entries.map(asset=>asset===entry?replacement:asset));
  return storage.putNode('world',{...data,assets:ref},[data.entities,ref].filter(Boolean));
}
const state=f=>({revision:f.world.revision,history:f.world.history.status(),
  objects:f.world.snapshot().objects,assets:f.world.assetModule.registry.listManifests()});

it('reveals an opened compiled articulation only after replaying its actual verifier, then closes it in the imported world',async()=>{
  installHeadlessAssetIO();
  const source=await fixture(),target=await fixture();
  const storage=blocks(),chunks=[];
  try{
    const root=await exportOpened(source,storage,chunks);
    const {data}=await storage.node(root);
    for await(const page of storage.pages(data.assets,'assets'))for(const entry of page)if(!entry.builtin){
      expect(entry.definition.verification).toBeUndefined();
      expect(entry.definition.compiler).toBeUndefined();
    }
    async function* archive(){yield* chunks;}
    const imported=await target.scene.importWorld(blocks(),archive(),loader());
    expect(imported.status).toBe('succeeded');
    const record=target.world.store.get('dial'),manifest=target.world.assetModule.getManifest(record.assetId);
    expect(manifest.verification.articulation).toMatchObject({ok:true,physicsRegistered:true,tested:1});
    expect(assetAdmission(manifest).layers.runtime.status).toBe('ready');
    const coordinate=(f,command)=>f.scene.inspect('dial').actions.find(action=>action.action===command).state.coordinate;
    const opened=coordinate(target,'close');
    expect(opened).toBeGreaterThan(1.2);
    expect(opened).toBeCloseTo(coordinate(source,'close'),1);
    expect(target.scene.inspect('dial',{actor:'observer'}).capabilities.find(c=>c.name==='close').reason).not.toBe('ACTION_IN_PROGRESS');
    await physical(target.scene,'close');
    const closed=coordinate(target,'open');
    expect(closed).toBeLessThan(.08);
    console.log(JSON.stringify({archiveArticulation:{opened,closed,tested:manifest.verification.articulation.tested}}));
  }finally{close(target);close(source);}
},60000);

it('restores captured completed poses without replaying an action; explicit pending targets remain distinct',async()=>{
  installHeadlessAssetIO();
  const source=await fixture(()=>createBlankWorld({id:'industrial-cabinet-lab'}));let completed,pending;
  try{
    await source.scene.addModel({id:'observer',asset:'builtin://agent',position:[0,0,0]});
    await source.scene.addModel({id:'dial',asset:observatoryDraft,position:[0,0,-4]});
    const old=await physical(source.scene,'open');
    const bundle=(await source.scene.save()).value;
    const item=bundle.snapshot.objects.find(o=>o.id==='dial');
    expect(item.state.parts.azimuth_pointer).toBe('open');
    expect(item.state.partTargets).toBeUndefined();
    expect(item.articulation[0].motorTarget).toBeGreaterThan(1.2);
    completed=await openScenePackage(bundle,loader());
    const restored=completed.snapshot().objects.find(o=>o.id==='dial');
    expect(restored.state).toEqual(item.state);
    expect(completed.inspect('dial',{actor:'observer'}).capabilities.find(c=>c.name==='close').reason).not.toBe('ACTION_IN_PROGRESS');
    expect(completed.inspect('dial').actions.find(c=>c.action==='open').state.coordinate).toBeGreaterThan(1.2);
    const fresh=await physical(completed,'close');
    expect(fresh.id).not.toBe(old.id);
    await source.world.setObjectActive('dial',false);
    await source.world.setObjectActive('dial',true);
    expect(source.scene.inspect('dial',{actor:'observer'}).capabilities.find(c=>c.name==='close').reason).not.toBe('ACTION_IN_PROGRESS');
    expect(source.scene.inspect('dial').actions.find(c=>c.action==='open').state.coordinate).toBeGreaterThan(1.2);
    // This is an explicit unowned authored motor request, not a completed
    // receipt or actor grant. The legacy pending behavior stays intact.
    source.world.interactions.setArticulationAction('dial','close',{partName:'azimuth_pointer'});
    const inFlight=(await source.scene.save()).value;
    expect(inFlight.snapshot.objects.find(o=>o.id==='dial').state.partTargets).toEqual({azimuth_pointer:'close'});
    pending=await openScenePackage(inFlight,loader());
    expect(pending.snapshot().objects.find(o=>o.id==='dial').state.partTargets).toEqual({azimuth_pointer:'close'});
    expect(pending.inspect('dial',{actor:'observer'}).capabilities.find(c=>c.name==='close').reason).toBe('ACTION_IN_PROGRESS');
  }finally{pending?.close();completed?.close();close(source);}
},60000);

it('rejects forged certificates, mismatched identity and actual verifier failures before touching the target',async()=>{
  installHeadlessAssetIO();
  const source=await fixture(),target=await fixture(),storage=blocks();
  try{
    const root=await exportOpened(source,storage);
    await target.scene.addModel({id:'keep',asset:'builtin://cup',position:[2,1,0]});
    const before=state(target);
    // Valid CAS hashes alone cannot grant runtime trust.
    const forged=await repackage(storage,root,entry=>({...entry,definition:{...entry.definition,verification:{articulation:{ok:true}}}}));
    const forgedCompiler=await repackage(storage,root,entry=>({...entry,definition:{...entry.definition,compiler:{quality:{status:'ready'}}}}));
    const mismatched=await repackage(storage,root,entry=>({...entry,definition:{...entry.definition,id:'another-model'}}));
    // The real verifier must reject a definition that names a nonexistent
    // movable node in the otherwise genuine, hash-valid GLB.
    const failed=await repackage(storage,root,entry=>{
      entry.definition.parts.azimuth_pointer.node='DoesNotExist';
      return entry;
    });
    // A different content-addressed binary cannot pass the GLB decode gate.
    const wrongResource=await repackage(storage,root,async entry=>{
      entry.resource=await storage.putResource([new Uint8Array([1,2,3])],{format:'model/gltf-binary'});
      return entry;
    });
    for(const [candidate,code] of [
      [forged,'WORLD_ASSET_PROOF_UNTRUSTED'],[forgedCompiler,'WORLD_ASSET_PROOF_UNTRUSTED'],
      [mismatched,'WORLD_ASSET_ID_CONFLICT'],[failed,'WORLD_ASSET_VERIFICATION_FAILED'],
      [wrongResource,'WORLD_ASSET_VERIFICATION_FAILED']
    ]){
      await expect(target.scene.prepareWorld(storage,candidate,loader())).rejects.toMatchObject({code});
      expect(state(target)).toEqual(before);
    }
    const external=await repackage(storage,root,async entry=>{
      entry.resource=await storage.putResource([externalGLB()],{format:'model/gltf-binary'});
      return entry;
    });
    await expect(target.scene.prepareWorld(storage,external,loader())).rejects.toMatchObject({
      code:'WORLD_ASSET_VERIFICATION_FAILED',cause:{message:'EXTERNAL_RESOURCE_FORBIDDEN'}});
    expect(state(target)).toEqual(before);
    await expect(prepareInternal(storage,root,{plugins:builtinEnvironmentPlugins(),createAssets:assets})).rejects.toMatchObject({code:'WORLD_ASSET_VERIFIER_REQUIRED'});
    await expect(prepareSlim(storage,root)).rejects.toMatchObject({code:'WORLD_ASSET_PROVIDER_REQUIRED'});
    expect(state(target)).toEqual(before);
  }finally{close(target);close(source);}
},60000);
