import { expect,it } from 'vitest';
import { randomBytes,randomUUID,createHash } from 'node:crypto';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client,StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startServer } from '../../apps/mcp-server/main.mjs';
import { TransferStore } from '../../apps/mcp-server/TransferStore.js';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

it('streams a real world archive through HTTP, imports it, rejects foreign files and rolls back a corrupt archive',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'mcp-world-file-')),token=randomBytes(32).toString('hex'),foreign=randomBytes(32).toString('hex');
 const app=await startServer({root,dataRoot:path.join(root,'assets'),port:0,tokens:[{identity:'a',token},{identity:'b',token:foreign}]});
 const base='http://127.0.0.1:'+app.port,client=new Client({name:'world-transfer',version:'1'});
 const headers={Authorization:'Bearer '+token};
 const request=(route,method='GET',body,auth=token)=>fetch(base+route,{method,headers:{Authorization:'Bearer '+auth,...(body instanceof Uint8Array?{'Content-Type':'application/octet-stream'}:{'Content-Type':'application/json'})},body:body===undefined?undefined:body instanceof Uint8Array?body:JSON.stringify(body)});
 const json=async(route,method,body,status=200)=>{const res=await request(route,method,body);const value=await res.json();expect(res.status,JSON.stringify(value)).toBe(status);return value;};
 const call=async(name,args={},error=false)=>{const res=await client.callTool({name,arguments:args});const value=JSON.parse(res.content[0].text);expect(!!res.isError,JSON.stringify(value)).toBe(error);return value;};
 const upload=async bytes=>{
  const task=await json('/uploads','POST',{bytes:bytes.length,sha256:hash(bytes)},201);
  const split=Math.floor(bytes.length/2),a=await json('/uploads/'+task.id+'/parts','POST',bytes.subarray(0,split),201);
  const b=await json('/uploads/'+task.id+'/parts','POST',bytes.subarray(split),201);
  const file=await json('/uploads/'+task.id+'/complete','POST',{partIds:[a.id,b.id]});expect(file.sha256).toBe(hash(bytes));return file;
 };
 try{
  await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp'),{requestInit:{headers}}));
  const a={worldSessionId:(await call('session_create')).worldSessionId};
  const initial=await call('scene_observe',a);
  await call('scene_apply',{...a,requestId:randomUUID(),operations:initial.objects.map(o=>({type:'remove',id:o.id}))});
  await call('scene_add_model',{...a,requestId:randomUUID(),model:{id:'world_box',position:[0,0,0],asset:{schema:'agentscape.asset-recipe',schemaVersion:1,id:'test/worldbox',parts:[{id:'box',geometry:{type:'box',size:[1,1,1]},position:[0,.5,0],material:{color:'#aabbcc',clearcoat:.8,clearcoatRoughness:.2,transmission:.3,ior:1.4,emissive:'#333333',emissiveIntensity:2,texture:{pattern:'stone',seed:21,resolution:64}}}]}}});
  const presentation={camera:{name:'Product camera',position:[3,2,4],target:[0,0,0]},lights:[{type:'point',name:'Product key',position:[0,3,0],intensity:20,castShadow:true}],environment:{preset:'courtyard',intensity:1.6,background:true}};
  const set=await call('scene_apply',{...a,requestId:randomUUID(),operations:[{type:'setPresentation',presentation}]});
  expect(set.status).toBe('succeeded');
  const savedPresentation=(await call('scene_observe',a)).presentation;
  expect(savedPresentation).toMatchObject(presentation);
  await call('scene_history',{...a,operation:'undo',requestId:randomUUID()});
  expect((await call('scene_observe',a)).presentation).toBeNull();
  await call('scene_history',{...a,operation:'redo',requestId:randomUUID()});
  expect((await call('scene_observe',a)).presentation).toEqual(savedPresentation);
  const invalid=await call('scene_apply',{...a,requestId:randomUUID(),operations:[{type:'setPresentation',presentation:{camera:{position:[0,0,0],target:[0,0,0]}}}]});
  expect(invalid.status).toBe('failed');
  expect((await call('scene_observe',a)).presentation).toEqual(savedPresentation);
  const visual=await call('scene_export_glb',a);
  expect(visual).toMatchObject({format:'glb',objectIds:['world_box'],cameras:1,lights:1});
  expect(visual.warnings).toContain('HDRI environment lighting is not embedded in glTF.');
  const visualResponse=await request('/files/'+visual.fileId+'/content');
  expect(visualResponse.status).toBe(200);
  const visualBytes=Buffer.from(await visualResponse.arrayBuffer());
  expect(visualBytes.subarray(0,4).toString()).toBe('glTF');
  expect(hash(visualBytes)).toBe(visual.sha256);
  const gltf=JSON.parse(visualBytes.subarray(20,20+visualBytes.readUInt32LE(12)));
  expect(gltf.cameras).toHaveLength(1);
  expect(gltf.images).toHaveLength(2);
  expect(gltf.materials[0].pbrMetallicRoughness.baseColorTexture).toBeDefined();
  expect(gltf.materials[0].normalTexture).toBeDefined();
  expect(gltf.materials[0].extensions).toMatchObject({KHR_materials_clearcoat:{clearcoatFactor:.8},KHR_materials_transmission:{transmissionFactor:.3},KHR_materials_ior:{ior:1.4},KHR_materials_emissive_strength:{emissiveStrength:2}});
  expect(gltf.extensions.KHR_lights_punctual.lights).toHaveLength(1);
  expect((await request('/files/'+visual.fileId+'/content','GET',undefined,foreign)).status).toBe(404);
  await json('/files/'+visual.fileId,'DELETE');
  expect((await call('scene_observe',a)).objects.map(o=>o.id)).toEqual(['world_box']);
  const saved=(await call('scene_save',{...a,format:'world-file'})).value;
  const res=await request('/files/'+saved.fileId+'/content');
  expect(res.status).toBe(200);const bytes=Buffer.from(await res.arrayBuffer());
  expect(bytes.subarray(0,8).toString()).toBe('ASWORLD1');expect(hash(bytes)).toBe(saved.sha256);
  expect((await request('/files/'+saved.fileId+'/content','GET',undefined,foreign)).status).toBe(404);
  await json('/files/'+saved.fileId,'DELETE');
  const file=await upload(bytes);
  const b={worldSessionId:(await call('session_create')).worldSessionId};
  const imported=await call('scene_import',{...b,requestId:randomUUID(),fileId:file.id});
  expect(imported.status).toBe('succeeded');
  expect((await call('scene_observe',b)).objects.map(o=>o.id)).toEqual(['world_box']);
  expect((await call('scene_observe',b)).presentation).toEqual(savedPresentation);
  const restoredVisual=await call('scene_export_glb',b);
  expect(restoredVisual).toMatchObject({cameras:1,lights:1,textures:2});
  expect(restoredVisual.sha256).toBe(visual.sha256);
  const restoredBytes=Buffer.from(await (await request('/files/'+restoredVisual.fileId+'/content')).arrayBuffer());
  const restoredGltf=JSON.parse(restoredBytes.subarray(20,20+restoredBytes.readUInt32LE(12)));
  expect(restoredGltf.cameras).toEqual(gltf.cameras);
  expect(restoredGltf.extensions.KHR_lights_punctual).toEqual(gltf.extensions.KHR_lights_punctual);
  await json('/files/'+restoredVisual.fileId,'DELETE');
  const without=await call('scene_export_glb',{...b,options:{camera:null,lights:[]}});
  expect(without).toMatchObject({cameras:0,lights:0});
  await json('/files/'+without.fileId,'DELETE');
  expect((await call('scene_observe',b)).presentation).toEqual(savedPresentation);
  const inline=(await call('scene_save',b)).value;
  expect(inline.snapshot.presentation).toEqual(savedPresentation);
  const c={worldSessionId:(await call('session_create')).worldSessionId};
  await call('scene_import',{...c,requestId:randomUUID(),bundle:inline});
  expect((await call('scene_observe',c)).presentation).toEqual(savedPresentation);
  await call('session_close',c);
  await json('/files/'+file.id,'DELETE');
  // Live lazy asset storage must remain after uploaded file is deleted.
  const again=(await call('scene_save',{...b,format:'world-file'})).value;
  expect(again.bytes).toBeGreaterThan(0);
  const broken=Buffer.from(bytes);broken[broken.length-8]^=255;
  const bad=await upload(broken);
  await call('scene_import',{...b,requestId:randomUUID(),fileId:bad.id},true);
  expect((await call('scene_observe',b)).objects.map(o=>o.id)).toEqual(['world_box']);
  await call('session_close',a);await call('session_close',b);
 }finally{await client.close().catch(()=>{});await app.close();await rm(root,{recursive:true,force:true});}
},90000);

it('enforces part, disk, digest, expiry and reader lease limits without retaining failed parts',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'mcp-transfer-store-'));let now=0;
 const store=await new TransferStore(root,{maxFileBytes:16,maxPartBytes:8,maxDiskBytes:16,ttlMs:1000,now:()=>now}).initialize();
 const chunks=async function*(...items){for(const item of items)yield Buffer.from(item);};
 try{
  const task=await store.create('a',{bytes:12,sha256:hash(Buffer.from('abcdefghijkl'))});
  await expect(store.create('b',{bytes:5})).rejects.toMatchObject({code:'TRANSFER_DISK_LIMIT'});
  await expect(store.part('b',task.id,chunks('abcd'))).rejects.toMatchObject({code:'TRANSFER_NOT_FOUND'});
  await expect(store.part('a',task.id,chunks('123456789'))).rejects.toMatchObject({code:'TRANSFER_PART_LIMIT'});
  expect(store.metadata(store.get('a',task.id,'pending')).receivedBytes).toBe(0);
  const a=await store.part('a',task.id,chunks('abcd')),b=await store.part('a',task.id,chunks('efghijkl'));
  await expect(store.complete('a',task.id,[b.id,a.id])).rejects.toMatchObject({code:'TRANSFER_HASH_MISMATCH'});
  await expect(store.complete('a',task.id,[a.id])).rejects.toMatchObject({code:'TRANSFER_INCOMPLETE'});
  const file=await store.complete('a',task.id,[a.id,b.id]);
  const lease=store.lease('a',file.id);
  await expect(store.cancel('a',file.id,'complete')).rejects.toMatchObject({code:'TRANSFER_BUSY'});
  lease.release();await store.cancel('a',file.id,'complete');expect(store.bytes).toBe(0);
  const expiring=await store.create('a',{bytes:16});now=1001;
  await expect(store.part('a',expiring.id,chunks('a'))).rejects.toMatchObject({code:'TRANSFER_EXPIRED'});
  await store.reap();expect(store.bytes).toBe(0);
  const cancelled=await store.create('a',{bytes:16});await store.cancel('a',cancelled.id,'pending');expect(store.bytes).toBe(0);
 }finally{await store.close();await rm(root,{recursive:true,force:true});}
});

it('delivers inline and file-backed Studio receipts through HTTP',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'bridge-file-'));
 const token=randomBytes(32).toString('hex');
 const app=await startServer({root,dataRoot:path.join(root,'assets'),port:0,tokens:[{identity:'a',token}]});
 const url='http://127.0.0.1:'+app.port;
 const bridge=app.studioBridge;
 const {worldSessionId:id,studioToken}=bridge.registerAuto(randomUUID(),'test','runtime-test');
 try{
  for(const file of [false,true]){
   const result={data:'x'.repeat(file?9*1024*1024:1200000)};
   const pending=bridge.call('a',id,'save',{}, {requestId:String(file)});
   const {request}=await bridge.poll(id,studioToken);
   const res=await fetch(url+'/studio-bridge/'+(file?'reply-file':'reply'),{
    method:'POST',headers:{Origin:'http://127.0.0.1:5173','content-type':'application/json',
     'x-studio-session':id,'x-studio-token':studioToken,'x-studio-request':request.requestId},
    body:JSON.stringify(file?result:{requestId:request.requestId,result,studioToken,worldSessionId:id})});
   expect(res.status).toBe(200);
   const receipt=await pending;
   if(!file){expect(receipt.data.length).toBe(result.data.length);continue;}
   const download=await fetch(url+'/files/'+receipt.fileId+'/content',{headers:{Authorization:'Bearer '+token}});
   expect(download.status).toBe(200);
   expect((await download.json()).data===result.data).toBe(true);
  }
 }finally{await app.close();await rm(root,{recursive:true,force:true});}
});

it('reaps completed files after the last download lease expires',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'transfer-lease-'));
 let now=0;
 const store=await new TransferStore(root,{ttlMs:10,maxEntries:1,now:()=>now}).initialize();
 try{
  const write=()=>store.createFile('a',w=>w.write(Buffer.from('file')));
  const {file}=await write();
  const lease=store.lease('a',file.id);
  now=20;await store.reap();
  expect(store.entries.size).toBe(1);
  lease.release();now=31;await store.reap();
  expect(store.entries.size).toBe(0);
  expect((await write()).file.bytes).toBe(4);
 }finally{await store.close();await rm(root,{recursive:true,force:true});}
});
