// Source-mode browser acceptance. With Vite running: node tests/browser/creative-resources-dev.mjs
// Override AGENTSCAPE_DEV_URL for another already-running Vite source server.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import sharp from 'sharp';
const origin=process.env.AGENTSCAPE_DEV_URL||'http://127.0.0.1:5173';
const b=await chromium.launch({channel:'chrome',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const p=await b.newPage({viewport:{width:1280,height:800}}),issues=[];
p.on('pageerror',e=>issues.push(e.message));
try {
 await p.route(origin+'/__creative_material_test',r=>r.fulfill({body:'<!doctype html><title>Creative PBR test</title><style>body{margin:0}#view{width:1100px;height:750px}</style><div id="view"></div>',contentType:'text/html'}));
 await p.goto(origin+'/__creative_material_test');
 const result=await p.evaluate(async()=>{
   const {AgentScape,loadCreativeAsset,buildCreativeAsset,searchCreativeResources}=await import('/sdk/engine/src/index.ts');
   const {createAssetModule}=await import('/modules/asset/AssetModule.js');
   const {managedHostWorld}=await import('/application/scene/ManagedHostBindings.js');
   const assetModule=()=>createAssetModule({volatile:true,manifests:{},manifestStore:null,libraryStore:null});
   async function checkMaps(bytes) {
     const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
     if(view.getUint32(0,true)!==0x46546c67)throw Error('not GLB');
     const doc=JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+view.getUint32(12,true))));
     const m=doc.materials.find(v=>v.pbrMetallicRoughness?.baseColorTexture&&v.normalTexture&&v.pbrMetallicRoughness.metallicRoughnessTexture);
     if(!m)throw Error('missing PBR map references');
     const textures=[m.pbrMetallicRoughness.baseColorTexture.index,m.normalTexture.index,m.pbrMetallicRoughness.metallicRoughnessTexture.index].map(i=>doc.images[doc.textures[i].source]);
     if(textures.some(i=>i.bufferView===undefined||i.uri))throw Error('external image');
     const binOffset=28+view.getUint32(12,true);
     const maps=await Promise.all(textures.map(async x=>{
       const bv=doc.bufferViews[x.bufferView],data=bytes.subarray(binOffset+(bv.byteOffset||0),binOffset+(bv.byteOffset||0)+bv.byteLength);
       const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('');
       return {bytes:bv.byteLength,sha256};
     }));
     return {maps,imageCount:doc.images.length};
   }
   const arch=await buildCreativeAsset('three-live.archway',{span:2.4,height:3.4,color:'#ffffff'},{materialId:'poly-haven/rock-wall-08'});
   const original=await checkMaps(arch.bytes);
   const rocks=await loadCreativeAsset('poly-haven/rock-moss-set-01');
   const recipe=searchCreativeResources({id:'creative/render/golden-hour'})[0];
   const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Weathered stone portal',environment:{type:'builtin',id:'blank-world'},objects:[]};
   const s=await AgentScape.open({project,canvas:'#view',assetModule:assetModule(),rendererMode:'webgl2'});
   window.creative=s;
   await s.addModel({id:'portal',asset:arch,transform:{position:[0,0,0]},level:'visual'});
   await s.addModel({id:'rocks',asset:rocks,transform:{position:[-2,0,-2],scale:.65},level:'visual'});
   await s.setStyle(recipe.stylePack);
   const camera={position:[5,3.3,7],target:[0,1.6,0],fov:40};
   const pr=await s.apply({operations:[{type:'setPresentation',presentation:{...s.observe().presentation,...recipe.presentation,camera:{name:'Stone study',...camera}}}]});
   if(pr.status!=='succeeded')throw Error('presentation '+JSON.stringify(pr));
   managedHostWorld(s).rendering.applyCameraState(camera);
   const bundle=(await s.save()).value;
   if(bundle.assets.length!==2)throw Error('unexpected asset count');
   const decoded=bundle.assets.map(a=>Uint8Array.from(atob(a.bytes),c=>c.charCodeAt(0)));
   const dig=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',arch.bytes)),x=>x.toString(16).padStart(2,'0')).join('');
   const counts=await Promise.all(decoded.map(checkMaps)); const i=counts.findIndex(c=>JSON.stringify(c.maps)===JSON.stringify(original.maps)); if(i<0)throw Error('saved GLB PBR map sizes differ '+JSON.stringify({original,counts,defs:bundle.assets.map(x=>x.definition)})); const savedDigest=bundle.assets[i].sha256;
   const saved=await checkMaps(decoded[i]);
   s.close();
   const fetchOriginal=window.fetch; let blocked=0;
   window.fetch=async(input,opts)=>{const url=String(input?.url??input);if(url.includes('/assets/creative/')||/^https?:/.test(url)&&!url.startsWith(location.origin)){blocked++;throw Error('source disabled');}return fetchOriginal(input,opts)};
   try {
     const t=await AgentScape.open({bundle:structuredClone(bundle),canvas:'#view',assetModule:assetModule(),rendererMode:'webgl2'});
     window.creative=t;
     managedHostWorld(t).rendering.applyCameraState(camera);
     const restored=t.observe().objects.map(o=>({id:o.id,physical:o.physicsRegistered}));
     const second=(await t.save()).value;
     const a=second.assets.find(a=>a.sha256===savedDigest);
     if(!a)throw Error('arch asset missing after reopen');
     const reopened=await checkMaps(Uint8Array.from(atob(a.bytes),c=>c.charCodeAt(0)));
     if(JSON.stringify(original)!==JSON.stringify(saved)||JSON.stringify(original)!==JSON.stringify(reopened))throw Error('map references changed');
     if(blocked)throw Error('reopen requested source files');
     return {archBytes:arch.bytes.length,archSha256:dig,savedSha256:savedDigest,original,saved,reopened,restored,embedded:second.assets.length,blocked,recipe:recipe.id,camera};
   }finally{window.fetch=fetchOriginal}
 });
 await p.waitForTimeout(800);
 await fs.mkdir('.tmp',{recursive:true});
 const screenshot='.tmp/creative-material-portal.png';
 const png=await p.locator('#view').screenshot({path:screenshot});
 const stats=await sharp(png).stats();
 const evidence={browser:'Chrome WebGL2 SwiftShader',...result,screenshot,pixelStdDev:stats.channels.slice(0,3).map(x=>Number(x.stdev.toFixed(2))),issues};
 assert.deepEqual(issues,[]);
 assert.ok(evidence.pixelStdDev[0]>5);
 console.log(JSON.stringify(evidence));
 await fs.writeFile('.tmp/creative-material-browser-evidence.json',JSON.stringify(evidence,null,2)+'\n');
 await p.evaluate(()=>window.creative?.close());
}finally{await b.close()}
