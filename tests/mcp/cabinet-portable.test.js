import {it,expect} from 'vitest';
import {startServer} from '../../apps/mcp-server/main.mjs';
import {connect} from '../../sdk/engine/client.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {assetDigest,canonicalAssetJson} from '../../modules/asset/model/AssetInputContracts.js';
const assets=()=>createAssetModule({volatile:true,manifestStore:null,libraryStore:null,gltfLoader:createHeadlessGLTFLoader()});
const hash=value=>assetDigest(new TextEncoder().encode(canonicalAssetJson(value)));
async function relock(bundle) {
  const {schema,schemaVersion,lock,...payload}=bundle;
  lock.content=await hash(payload);
}
it('reuses trusted packaged cabinet bytes across MCP export, fresh Node asset store and repeated imports',async()=>{
  const root=await mkdtemp(join(tmpdir(),'portable-cabinet-')),token=randomBytes(32).toString('hex');
  let server,client,scene,legacyScene;
  try {
    server=await startServer({root,dataRoot:join(root,'assets'),port:0,tokens:[{identity:'cabinet-owner',token}],codeExecution:{mode:'disabled'}});
    client=await connect({url:'http://127.0.0.1:'+server.port+'/mcp',token});
    const world=(await client.execute('world.create')).data.worldSessionId;
    const destination=(await client.execute('world.create')).data.worldSessionId;
    const bundle=(await client.execute('scene.save',{}, {world})).data.value;
    const cabinet=bundle.snapshot.objects.find(o=>o.id==='cabinet_01');
    expect(cabinet.assetId).toMatch(/^asset_[a-f0-9]{64}$/);
    expect(bundle.assets.find(a=>a.id===cabinet.assetId)).toBeDefined();
    scene=await openScenePackage(bundle,{assetModule:assets()});
    expect(scene.observe({limit:20}).objects.find(o=>o.id==='cabinet_01')).toMatchObject({physicsRegistered:true,type:'cabinet'});
    expect(scene.snapshot().objects.find(o=>o.id==='cabinet_01').articulation).toHaveLength(1);
    for(let i=0;i<2;i++){
      const result=await client.call('scene_import',{bundle,requestId:randomUUID()},{world:destination});
      expect(result.data.value.objects).toBeGreaterThan(0);
    }
    // Older v1 exports used the catalog's cabinet id. Reuse only proven identical content.
    const legacy=structuredClone(bundle),old=legacy.snapshot.objects.find(o=>o.id==='cabinet_01');
    legacy.assets.find(a=>a.id===old.assetId).id='cabinet';old.assetId='cabinet';await relock(legacy);
    legacyScene=await openScenePackage(legacy,{assetModule:assets()});
    expect(legacyScene.observe({limit:20}).objects.find(o=>o.id==='cabinet_01')).toMatchObject({asset:'cabinet',physicsRegistered:true});
    const conflict=structuredClone(legacy);conflict.assets[0].definition.label='untrusted cabinet';await relock(conflict);
    await expect(openScenePackage(conflict,{assetModule:assets()})).rejects.toThrow('ASSET_ID_CONFLICT');
    expect(await createHeadlessGLTFLoader().readTrustedBytes('/assets/../private.glb')).toBeNull();
    await client.execute('world.close',{}, {world});await client.execute('world.close',{}, {world:destination});
  }finally{scene?.close();legacyScene?.close();await client?.close();await server?.close();await rm(root,{recursive:true,force:true});}
},30000);
