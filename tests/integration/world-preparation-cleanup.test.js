import { it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { createSession } from '../../application/createSession.js';
import { createBlankWorld } from '../../modules/world/content/blankWorld.js';
import { WorldStorage } from '../../application/scene/WorldStorage.js';
import { writeWorldDocument, EnvironmentPlugins } from '../../application/scene/WorldDocument.js';
import { prepareWorld } from '../../application/scene/WorldIO.js';

const createStorage = () => {
  const blocks = new Map();
  return new WorldStorage({
    async read(hash,size) {
      const bytes=blocks.get(hash);
      if (!bytes || bytes.byteLength!==size) throw new Error('MISSING_BLOCK');
      return bytes.slice();
    },
    async write(hash,bytes) {if (!blocks.has(hash)) blocks.set(hash,bytes.slice());}
  });
};
async function document() {
  const session=createSession(null,{environmentFactory:()=>createBlankWorld({id:'prepare-cleanup-world'})});
  await session.world.init();
  const storage=createStorage();
  try {return {storage,root:await writeWorldDocument(session.world,storage)};}
  finally {session.scene.close();session.world.dispose();}
}

it('releases the prepared asset loader when environment construction fails before commit',async()=>{
  const {storage,root}=await document();
  const dispose=vi.fn();
  const plugins=new EnvironmentPlugins().register('prepare-cleanup-world',{
    create:async()=>{throw new Error('INJECTED_ENVIRONMENT_FAILURE');}
  });
  await expect(prepareWorld(storage,root,{plugins,gltfLoader:{loadScene:async()=>new THREE.Group(),dispose}}))
    .rejects.toThrow('INJECTED_ENVIRONMENT_FAILURE');
  expect(dispose).toHaveBeenCalledTimes(1);
});

it('releases both environment and loader exactly once on plugin mismatch',async()=>{
  const {storage,root}=await document();
  const releaseEnv=vi.fn(),releaseLoader=vi.fn();
  const plugins=new EnvironmentPlugins().register('prepare-cleanup-world',{
    create:async()=>({id:'unexpected-world',root:new THREE.Group(),colliders:[],dispose:releaseEnv})
  });
  await expect(prepareWorld(storage,root,{plugins,gltfLoader:{loadScene:async()=>new THREE.Group(),dispose:releaseLoader}}))
    .rejects.toMatchObject({code:'WORLD_PLUGIN_ID_MISMATCH'});
  expect(releaseEnv).toHaveBeenCalledTimes(1);
  expect(releaseLoader).toHaveBeenCalledTimes(1);
});

async function targetFixture() {
  const oldEnvironment=createBlankWorld({id:'prepare-cleanup-world'});
  const original=vi.spyOn(oldEnvironment,'dispose');
  const session=createSession(null,{environmentFactory:()=>oldEnvironment});
  await session.world.init();
  await session.scene.addModel({id:'existing',asset:'builtin://cup',position:[2,1,0]});
  return {...session,oldEnvironment,original};
}

function candidateFixture() {
  const environment=createBlankWorld({id:'prepare-cleanup-world'});
  const releaseEnv=vi.spyOn(environment,'dispose');
  const releaseLoader=vi.fn();
  const gltfLoader={loadScene:async()=>new THREE.Group(),dispose:releaseLoader};
  const plugins=new EnvironmentPlugins().register(environment.id,{create:()=>environment});
  return {environment,releaseEnv,releaseLoader,gltfLoader,plugins};
}

it('releases a prepared world if the commit stage callback throws before installation',async()=>{
  const {storage,root}=await document();
  const {world,scene}=await targetFixture();
  const candidate=candidateFixture();
  const prepared=await prepareWorld(storage,root,{...candidate,onStage:stage=>{if(stage==='commit')throw Error('STAGE_FAILED');}});
  const snapshot=world.snapshot();
  try {
    await expect(prepared.commit(world)).rejects.toThrow('STAGE_FAILED');
    prepared.dispose();
    expect(candidate.releaseEnv).toHaveBeenCalledOnce();
    expect(candidate.releaseLoader).toHaveBeenCalledOnce();
    expect(world.snapshot()).toEqual(snapshot);
  } finally {prepared.dispose();scene.close();world.dispose();}
});

it('preserves preparation failure and attempts loader cleanup even when environment disposal throws',async()=>{
  const {storage,root}=await document();
  const releaseEnv=vi.fn(()=>{throw Error('CLEANUP_FAILED');}),releaseLoader=vi.fn();
  const plugins=new EnvironmentPlugins().register('prepare-cleanup-world',{
    create:()=>({id:'wrong',root:new THREE.Group(),colliders:[],dispose:releaseEnv})
  });
  const report=vi.spyOn(console,'warn').mockImplementation(()=>{});
  try {
    await expect(prepareWorld(storage,root,{plugins,gltfLoader:{loadScene:async()=>new THREE.Group(),dispose:releaseLoader}}))
      .rejects.toMatchObject({code:'WORLD_PLUGIN_ID_MISMATCH'});
    expect(releaseEnv).toHaveBeenCalledOnce();
    expect(releaseLoader).toHaveBeenCalledOnce();
  } finally {report.mockRestore();}
});

it('rolls back a cancelled world commit after environment installation and preserves the original history',async()=>{
  const {storage,root}=await document();
  const {world,scene,oldEnvironment,original}=await targetFixture();
  const before=world.snapshot(),revision=world.revision,history=world.history.status(),assets=world.assetModule;
  const candidate=candidateFixture(),controller=new AbortController();
  const prepared=await prepareWorld(storage,root,{...candidate,signal:controller.signal});
  const apply=world.serializer.applyScene.bind(world.serializer);
  let release,started;
  const gate=new Promise(resolve=>{release=resolve;});
  const entered=new Promise(resolve=>{started=resolve;});
  const spy=vi.spyOn(world.serializer,'applyScene').mockImplementationOnce(async(...args)=>{started();await gate;return apply(...args);});
  const outcome=prepared.commit(world).then(value=>({value}),error=>({error}));
  await entered;
  try {
    expect(world.environment).toBe(candidate.environment);
    controller.abort();release();
    expect(await outcome).toMatchObject({error:{code:'WORLD_CANCELLED'}});
    expect(world.environment).toBe(oldEnvironment);
    expect(world.assetModule).toBe(assets);
    expect(world.snapshot()).toEqual(before);
    expect(world.revision).toBe(revision);
    expect(world.history.status()).toEqual(history);
    expect(original).not.toHaveBeenCalled();
    expect(candidate.releaseEnv).toHaveBeenCalledOnce();
    expect(candidate.releaseLoader).toHaveBeenCalledOnce();
    expect(spy).toHaveBeenCalledTimes(2);
  } finally {release();await outcome;prepared.dispose();scene.close();world.dispose();}
});

it('disposes old and candidate resources once when a world closes during import without reconstructing it',async()=>{
  const {storage,root}=await document();
  const {world,scene,original}=await targetFixture();
  const candidate=candidateFixture();
  const prepared=await prepareWorld(storage,root,candidate);
  const apply=world.serializer.applyScene.bind(world.serializer);
  let release,started;
  const gate=new Promise(resolve=>{release=resolve;});
  const entered=new Promise(resolve=>{started=resolve;});
  const spy=vi.spyOn(world.serializer,'applyScene').mockImplementationOnce(async(...args)=>{started();await gate;return apply(...args);});
  world.simulation.play();
  const revision=world.revision;
  const outcome=prepared.commit(world).then(value=>({value}),error=>({error}));
  await entered;
  try {
    world.dispose();release();
    expect(await outcome).toMatchObject({error:{code:'WORLD_RUNTIME_DISPOSED'}});
    expect(spy).toHaveBeenCalledOnce();
    expect(original).toHaveBeenCalledOnce();
    expect(candidate.releaseEnv).toHaveBeenCalledOnce();
    expect(candidate.releaseLoader).toHaveBeenCalledOnce();
    expect(world.faultCode).toBeUndefined();
    expect(world.revision).toBe(revision);
    expect(world.store.size).toBe(0);
    expect(world.simulation.running).toBe(false);
  } finally {release();await outcome;prepared.dispose();scene.close();world.dispose();}
});

it('transfers an imported loader to the Runtime and releases it on replacement and close',async()=>{
  const {storage,root}=await document();
  const {world,scene,original}=await targetFixture();
  const first=candidateFixture(),second=candidateFixture();
  const a=await prepareWorld(storage,root,first),b=await prepareWorld(storage,root,second);
  try {
    await a.commit(world);a.dispose();
    expect(original).toHaveBeenCalledOnce();
    expect(first.releaseEnv).not.toHaveBeenCalled();
    expect(first.releaseLoader).not.toHaveBeenCalled();
    await b.commit(world);b.dispose();
    expect(first.releaseEnv).toHaveBeenCalledOnce();
    expect(first.releaseLoader).toHaveBeenCalledOnce();
    expect(second.releaseLoader).not.toHaveBeenCalled();
    scene.close();world.dispose();world.dispose();
    expect(second.releaseEnv).toHaveBeenCalledOnce();
    expect(second.releaseLoader).toHaveBeenCalledOnce();
  } finally {a.dispose();b.dispose();scene.close();world.dispose();}
});
