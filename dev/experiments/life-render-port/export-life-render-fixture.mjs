// Export a fixed, real Life district static-mesh workload for engine comparisons.
// Only actual source factories and the authored district are used. No visual proxies for actors.
import * as THREE from 'three';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {createLifeDistrict} from '../../../modules/world/content/lifeDistrict.js';
import {createDistrictProject} from '../../../apps/life/district.js';
import {builtinAssetFactories} from '../../../modules/asset/loading/builtins/BuiltinAssets.js';
import {installHeadlessImageSupport} from '../../../application/world-authoring/HeadlessImageExport.js';
import {installHeadlessAssetIO} from '../../../apps/mcp-server/HeadlessAssetIO.js';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';

const grid=Number(process.argv[3]??1);
if(![1,10].includes(grid))throw Error('Supported frozen grids: 1 or 10');
const destination=resolve(process.argv[2]??(grid===1?'.tmp/life-render-port':'.tmp/life-render-stress'));
await mkdir(destination,{recursive:true});
const district=createLifeDistrict();
const scene=new THREE.Scene();
for(const child of [...district.root.children]){
  if(child.isLight)continue;
  scene.add(child);
}
const excluded=[];
for(const spec of createDistrictProject().objects){
  const asset=spec.asset.replace('builtin://','');
  // Character render skins use GLB and animation. Their invisible headless proxy
  // is intentionally not substituted into a static geometry comparison.
  if(asset==='agent'){excluded.push(spec.id);continue;}
  if(!builtinAssetFactories[asset])throw new Error('Missing authored mesh: '+asset);
  const obj=await builtinAssetFactories[asset]();
  obj.name=spec.id;
  obj.position.set(...spec.transform.position);
  scene.add(obj);
}
if(grid===10){
  const tile=new THREE.Group();
  for(const child of [...scene.children])tile.add(child);
  for(let z=0;z<grid;z++)for(let x=0;x<grid;x++){
    const instance=tile.clone(true);
    instance.name='district_'+x+'_'+z;
    instance.position.set((x-4.5)*26,0,(z-4.5)*17);
    scene.add(instance);
  }
}
scene.updateMatrixWorld(true);
let meshes=0,triangles=0,vertices=0;
scene.traverse(n=>{
  if(!n.isMesh)return;
  meshes++;
  vertices+=n.geometry.attributes.position.count;
  triangles+=(n.geometry.index?.count??n.geometry.attributes.position.count)/3;
});
installHeadlessAssetIO();
const restore=installHeadlessImageSupport();
let bytes;
try{bytes=Buffer.from(await new GLTFExporter().parseAsync(scene,{binary:true,onlyVisible:true}));}
finally{restore?.();}
const sha256=createHash('sha256').update(bytes).digest('hex');
// This historical probe is not an exporter for the current, evolving Life world.
// Never label different generated geometry as the frozen 2026-12-25 baseline.
const frozenHash=grid===1
  ? '9961e0bcda13efc66bc897a324087f3088a2ad869f00fce4f19a5725bf952065'
  : '4786fb752d44e4c0cdf6dbb6f70e4cac4851a42718c450af590695b3b13f7534';
if(sha256!==frozenHash)throw Error('FROZEN_LIFE_FIXTURE_MISMATCH: use historical detached worktree e747a0a13f083e6e8dc556213518d28a51e94271; see dev/benchmarks/life-render-research.md. Actual SHA-256: '+sha256);
const manifest={
  version:1,coordinateSystem:'gltf-rh-y-up-meters',sourceCommit:'d8db0931678e7fb66b16f8dff92363c38eff8037',
  scene:{glb:'scene.glb',sha256,bytes:bytes.length,scope:grid===1?'authored Life district and actual static furniture; no actor proxies or physics/animations':'100 copies of the identical authored static district, shared geometry/material, no actor proxies or simulation',excluded,meshes,triangles,vertices},
  render:{width:1280,height:720,vsync:false,targetFps:0,mode:'unlit',clearColor:'#e8eee6',shadows:false,postProcessing:false},
  camera:grid===10?{fovY:60,near:0.05,far:700,durationSec:10,keyframes:[
    {t:0,position:[1,165,170],target:[0,0,0]},
    {t:2.5,position:[-117,20,90],target:[-110,0,68]},
    {t:5,position:[-1,40,65],target:[0,0,0]},
    {t:7.5,position:[117,20,-65],target:[110,0,-68]},
    {t:10,position:[1,165,170],target:[0,0,0]},
  ]}:{fovY:60,near:0.05,far:100,durationSec:10,keyframes:[
     {t:0,position:[1,19,23],target:[0,0,0]},
     {t:2.5,position:[-19,16,17],target:[-4,0,0]},
     {t:5,position:[-1,12,17],target:[0,0,-0.6]},
     {t:7.5,position:[19,16,17],target:[4,0,0]},
     {t:10,position:[1,19,23],target:[0,0,0]},
  ]},
  benchmark:{warmupSec:5,measureSec:10}
};
const manifestText=JSON.stringify(manifest,null,2)+'\n';
const expectedManifestHash=grid===1
  ? '09b2cbe933a183200c6edca470c0150c5eff7f1e4544a6b3cd508da87423bd37'
  : '7962f60b18103d76f82602619ab1ce93ce6e1319e5271ad3c007ab12c230b818';
if(createHash('sha256').update(manifestText).digest('hex')!==expectedManifestHash)
  throw Error('FROZEN_LIFE_MANIFEST_MISMATCH: see dev/benchmarks/life-render-research.md');
await writeFile(join(destination,'scene.glb'),bytes);
await writeFile(join(destination,'scene.json'),manifestText);
console.log(JSON.stringify(manifest));
