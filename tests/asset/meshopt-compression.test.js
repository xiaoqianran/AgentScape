import {readFile} from 'node:fs/promises';
import {it,expect} from 'vitest';
import {createHash} from 'node:crypto';
import {compressAssetGLB} from '../../modules/asset/production/compiler/CompressAssetGLB.js';
import {AssetCompiler} from '../../modules/asset/production/compiler/AssetCompiler.js';
import {assetDigest,assertEmbeddedGLB,portableAssetDefinition} from '../../modules/asset/model/AssetInputContracts.js';
import {createAssetGLTFIO} from '../../modules/asset/production/compiler/gltfIO.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {buildCreativeAsset} from '../../application/creative/CreativeAssets.js';
import {unzipSync,strFromU8} from 'three/addons/libs/fflate.module.js';

const assets=()=>createAssetModule({volatile:true,manifestStore:null,libraryStore:null,gltfLoader:createHeadlessGLTFLoader()});
const rockFile=new URL('../../public/assets/creative/rock-moss-set-01-1k.glb',import.meta.url);
const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Meshopt',environment:{type:'builtin',id:'monument-hall'},objects:[]};
const ext='EXT_meshopt_compression';
const bytesOf=async file=>new Uint8Array(await readFile(file));
const materialState=object=>{
  const nodes=[];
  object.traverse(node=>{if(node.isMesh){
    const material=node.material;
    nodes.push({name:node.name,vertices:node.geometry.attributes.position.count,
      material:material.name,maps:['map','normalMap','roughnessMap'].map(key=>material[key]?
        {width:material[key].image.width,height:material[key].image.height,
          hash:createHash('sha256').update(material[key].image.data).digest('hex')}:null)});
  }});
  return nodes;
};

it('keeps real PBR images and named meshes byte-exact after Meshopt compression and portable reopen',async()=>{
  installHeadlessAssetIO();
  const source=await bytesOf(rockFile),sourceHash=await assetDigest(source);
  const output=await compressAssetGLB({bytes:source});
  expect(output.status).toBe('compressed');expect(output.sourceHash).toBe(sourceHash);
  expect(output.afterBytes).toBeLessThan(output.beforeBytes);
  expect(await assetDigest(source)).toBe(sourceHash);
  expect(assertEmbeddedGLB(output.bytes).extensionsRequired).toContain(ext);
  const loader=createHeadlessGLTFLoader();
  expect(materialState(await loader.loadBytes(output.bytes))).toEqual(materialState(await loader.loadBytes(source)));
  const scene=await openScene({project,assetModule:assets()});let reopened;
  try {
    await scene.addModel({id:'rock',asset:{kind:'glb',bytes:output.bytes},level:'visual'});
    const archive=(await scene.saveArchive()).value;
    const entries=unzipSync(archive),manifest=JSON.parse(strFromU8(entries['world.json']));
    expect(manifest.assets).toHaveLength(1);
    expect(assertEmbeddedGLB(entries['assets/'+manifest.assets[0].sha256+'.glb']).extensionsRequired).toContain(ext);
    reopened=await openScenePackage(archive,{assetModule:assets()});
    expect(reopened.observe().objects.find(o=>o.id==='rock')).toMatchObject({physicsRegistered:false});
    const next=JSON.parse(strFromU8(unzipSync((await reopened.saveArchive()).value)['world.json']));
    expect(next.assets.map(x=>x.sha256)).toEqual(manifest.assets.map(x=>x.sha256));
  } finally {reopened?.close();scene.close();}
},30000);

it('preserves compiler geometry, part and physical collider identities',async()=>{
  installHeadlessAssetIO();
  const source=(await buildCreativeAsset('three-live.column',{height:3.4,style:'doric'})).bytes;
  const output=await compressAssetGLB({bytes:source});
  expect(output.status).toBe('compressed');
  const compiler=new AssetCompiler({version:'test'});
  const compile=bytes=>compiler.compile({bytes,sourceName:'column.glb',assetId:'column',authoringIntent:{usage:'static'},persist:false});
  const a=await compile(source),b=await compile(output.bytes);
  expect(portableAssetDefinition(b.manifest)).toEqual(portableAssetDefinition(a.manifest));
  expect(b.geometry.bounds).toEqual(a.geometry.bounds);
  expect(b.inspection.nodes).toEqual(a.inspection.nodes);
  expect(assertEmbeddedGLB(b.optimizedBytes).extensionsRequired).toContain(ext);
},30000);

it('avoids recompressing an already compressed asset and preserves tiny original bytes',async()=>{
  const source=await bytesOf(rockFile),compressed=await compressAssetGLB({bytes:source});
  const repeated=await compressAssetGLB({bytes:compressed.bytes});
  expect(repeated.status).toBe('unchanged');expect(repeated.reason).toBe('ALREADY_COMPRESSED');
  expect(repeated.sha256).toBe(compressed.sha256);expect(repeated.bytes).toEqual(compressed.bytes);
  const tiny=await bytesOf(new URL('../../public/assets/cabinet.glb',import.meta.url));
  const result=await compressAssetGLB({bytes:tiny});
  expect(result.status).toBe('unchanged');expect(result.bytes).toEqual(tiny);
  await expect(compressAssetGLB({bytes:new Uint8Array(1)})).rejects.toThrow('ASSET_INPUT_INVALID');
});

it('checks the decoded byte budget before invoking Meshopt decompression',async()=>{
  const source=await bytesOf(rockFile),compressed=await compressAssetGLB({bytes:source});
  const io=createAssetGLTFIO(),doc=await io.binaryToJSON(compressed.bytes);
  const view=doc.json.bufferViews.find(view=>view.extensions?.[ext]);
  view.extensions[ext].count=100_000_000;
  view.byteLength=view.extensions[ext].count*view.extensions[ext].byteStride;
  await expect(io.readJSON(doc)).rejects.toMatchObject({code:'ASSET_MESHOPT_DECODE_LIMIT'});
});
