import { it, expect } from 'vitest';
import { createHeadlessWorld } from '../../sdk/runtime/src/index.js';
import { exportWorld, importWorld, prepareWorld, WorldStorage, MemoryWorldBlocks } from '../../sdk/runtime/src/storage.js';
import { AgentScape } from '../../sdk/engine/src/index.ts';
import { createSession } from '../../application/createSession.js';
import { createBlankWorld } from '../../modules/world/content/blankWorld.js';
import { createAssetModule } from '../../modules/asset/AssetModule.js';
import { createHeadlessGLTFLoader } from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import { installHeadlessAssetIO } from '../../apps/mcp-server/HeadlessAssetIO.js';

const storage = () => new WorldStorage(new MemoryWorldBlocks());

it('roundtrips the same blank-world archive between slim Runtime and Engine', async()=>{
  const slim=createHeadlessWorld(), fresh=createHeadlessWorld(), full=await AgentScape.open({environment:'monument-hall',autoStart:false});
  try {
    await slim.init();await fresh.init();
    await slim.mutate('cup',()=>slim.commands.spawn('cup',{id:'a',position:[1,2,3]}));
    const blocks=storage(),chunks=[];
    await exportWorld(slim,blocks,{write:bytes=>chunks.push(bytes.slice())});
    async function* archive(){yield* chunks;}
    expect((await full.importWorld(storage(),archive())).status).toBe('succeeded');
    expect(full.snapshot().objects[0].id).toBe('a');
    await full.addModel({id:'b',asset:'builtin://cup',position:[-1,1,2]});
    const reverse=[];
    expect((await full.exportWorld(storage(),{write:bytes=>reverse.push(bytes.slice())})).status).toBe('succeeded');
    async function* engineArchive(){yield* reverse;}
    await importWorld(fresh,storage(),engineArchive());
    expect(fresh.snapshot().objects.map(x=>x.id)).toEqual(['a','b']);
    expect(fresh.snapshot().objects[0].transform.position).toEqual([1,2,3]);
  } finally {slim.dispose();fresh.dispose();full.close();}
});

it('requires full Engine for authored environments and external GLB instead of replacing the live world', async()=>{
  installHeadlessAssetIO();
  const target=createHeadlessWorld();
  const source=createSession(null,{environmentFactory:createBlankWorld,assetModule:createAssetModule({
    gltfLoader:createHeadlessGLTFLoader(),manifestStore:null,libraryStore:null
  })});
  const env=await AgentScape.open({environment:'monument-hall',autoStart:false});
  try{
    await target.init();await source.world.init();
    await target.mutate('keep',()=>target.commands.spawn('cup',{id:'keep'}));
    const before=target.snapshot(),revision=target.revision;
    const missingEnvironment=storage(),envRoot=(await env.exportWorld(missingEnvironment)).value;
    await expect(prepareWorld(missingEnvironment,envRoot)).rejects.toThrow('WORLD_PLUGIN_UNAVAILABLE');
    const asset=await source.world.assetModule.importRecipe({
      schema:'agentscape.asset-recipe',schemaVersion:1,id:'sample/world-cube',
      parts:[{id:'body',geometry:{type:'box',size:[1,1,1]}}],
      capabilities:{level:'physical',physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[0.5,0.5,0.5],translation:[0,0,0]}]}}
    });
    await source.scene.addModel({id:'box',asset:asset.asset,level:'physical'});
    await expect(exportWorld(source.world,storage())).rejects.toThrow('WORLD_ASSET_PROVIDER_REQUIRED');
    const chunks=[];
    await source.scene.exportWorld(storage(),{write:bytes=>chunks.push(bytes.slice())});
    async function* archive(){yield* chunks;}
    await expect(importWorld(target,storage(),archive())).rejects.toThrow('WORLD_ASSET_PROVIDER_REQUIRED');
    expect(target.snapshot()).toEqual(before);expect(target.revision).toBe(revision);
  } finally {target.dispose();source.scene.close();source.world.dispose();env.close();}
},60000);
