import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Scene,Vector3 } from 'three';
import { afterEach,expect,it,vi } from 'vitest';
import { loadGeneratedWorldManifest } from '../../modules/world/generated/GeneratedWorldLoader.js';
import { readVisualChunkBytes,preflightVisualGLB } from '../../modules/world/generated/VisualChunkSource.js';

afterEach(()=>vi.unstubAllGlobals());
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const box=x=>({min:[x,0,0],max:[x+1,1,1]});
const glbHeader=doc=>{
  const json=Buffer.from(JSON.stringify(doc)),n=Math.ceil(json.length/4)*4;
  const bytes=Buffer.alloc(20+n,0x20);
  bytes.writeUInt32LE(0x46546c67,0);bytes.writeUInt32LE(2,4);bytes.writeUInt32LE(bytes.length,8);
  bytes.writeUInt32LE(n,12);bytes.writeUInt32LE(0x4e4f534a,16);json.copy(bytes,20);return bytes;
};

it('reads a real HTTP manifest and Meshopt GLB tiles, verifies bytes and hash, preserves proxies and cancels an in-flight download',async()=>{
  vi.stubGlobal('ProgressEvent',Event);
  const data=await readFile(new URL('../fixtures/meshopt-triangle.glb',import.meta.url));
  const hash=sha(data),calls=[],closed=[];
  const tile=(id,x,path,sha256=hash)=>({id,path,bytes:data.length,sha256,bounds:box(x)});
  const manifest={schemaVersion:1,id:'remote-residency-fixture',artifacts:{
    environment:{path:'base.glb',format:'glb'},
    collision:{path:'base.glb',format:'glb'},navigation:{path:'base.glb',format:'glb'},
    visualChunks:{loadRadius:6,retainRadius:8,requireIntegrity:true,maxInputBytes:16384,maxResidentBytes:8192,maxChunkBytes:2048,maxTiles:2,concurrency:1,
      tiles:[{...tile('west',0,'west.glb'),lods:[{distance:3,path:'west-low.glb',bytes:data.length,sha256:hash}]},
        tile('bad',30,'bad.glb','0'.repeat(64)),tile('slow',60,'slow.glb')]}
  }};
  const server=createServer((req,res)=>{
    calls.push(req.url);
    if(req.url==='/world/manifest.json'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(manifest));return;}
    if(req.url==='/world/slow.glb'){
      res.writeHead(200,{'Content-Type':'model/gltf-binary','Content-Length':data.length});
      res.write(data.subarray(0,16));res.on('close',()=>closed.push(req.url));return;
    }
    if(req.url==='/world/base.glb'||req.url==='/world/west.glb'||req.url==='/world/west-low.glb'||req.url==='/world/bad.glb'){
      res.writeHead(200,{'Content-Type':'model/gltf-binary'});
      res.write(data.subarray(0,17));res.end(data.subarray(17));return;
    }
    res.writeHead(404);res.end();
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  let world,stream;
  try{
    world=await loadGeneratedWorldManifest('http://127.0.0.1:'+server.address().port+'/world/manifest.json');
    const scene=new Scene(),errors=vi.fn(),before=structuredClone(world.colliders);
    expect(calls.filter(url=>!['/world/manifest.json','/world/base.glb'].includes(url))).toEqual([]);
    stream=world.createVisualChunks(scene,errors);
    const group=scene.getObjectByName('GeneratedVisualChunks');
    expect(group.userData.visualDecorationRoot).toBe(true);
    const ready=async(position)=>{
      stream.update(position);await vi.waitFor(()=>expect(stream.status().pending).toBe(0),{timeout:5000});
      stream.update(position);expect(stream.status().ready).toBe(true);
    };
    await ready(new Vector3(0,0,0));
    expect(group.children).toHaveLength(1);
    const original=group.children[0],released=vi.spyOn(original.geometry,'dispose');
    expect(Array.from(original.geometry.attributes.position.array)).toEqual([0,0,0,1,0,0,0,0,1]);
    stream.update(new Vector3(5,0,0));expect(original.visible).toBe(true);
    await vi.waitFor(()=>expect(stream.status().pending).toBe(0),{timeout:5000});
    stream.update(new Vector3(5,0,0));
    expect(group.children).toHaveLength(1);expect(group.children[0]).not.toBe(original);
    expect(released).toHaveBeenCalledTimes(1);
    expect(stream.status().reservedBytes).toBeLessThanOrEqual(8192);
    stream.update(new Vector3(30,0,0));
    await vi.waitFor(()=>expect(stream.status().failed).toEqual(['bad@0']),{timeout:5000});
    expect(group.children).toHaveLength(0);
    expect(errors.mock.calls[0][1].code).toBe('VISUAL_CHUNK_HASH_MISMATCH');
    stream.update(new Vector3(60,0,0));
    await vi.waitFor(()=>expect(calls).toContain('/world/slow.glb'),{timeout:5000});
    stream.update(new Vector3(1000,0,0));
    await vi.waitFor(()=>expect(closed).toContain('/world/slow.glb'),{timeout:5000});
    await vi.waitFor(()=>expect(stream.status().pending).toBe(0),{timeout:5000});
    expect(stream.status()).toMatchObject({resident:0,reservedBytes:0,canceled:1});
    expect(world.colliders).toEqual(before);
    expect(world.navigationRoot.children).toHaveLength(1);
    expect(world.root.getObjectByName('west')).toBeUndefined();
    expect(errors).toHaveBeenCalledTimes(1);
  }finally{
    stream?.dispose();world?.dispose();
    server.closeAllConnections?.();
    await new Promise(resolve=>server.close(resolve));
  }
},20000);

it('cancels oversized advertised and chunked bodies without accepting partial bytes',async()=>{
  const cancel=vi.fn();
  let stream=new ReadableStream({pull(){},cancel});
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(stream,{headers:{'content-length':'99'}})));
  await expect(readVisualChunkBytes({url:'https://example.invalid/large.glb'},{maxInputBytes:8})).rejects.toMatchObject({code:'VISUAL_CHUNK_INPUT_LIMIT'});
  expect(cancel).toHaveBeenCalledTimes(1);
  const overflowCancel=vi.fn();
  stream=new ReadableStream({start(c){c.enqueue(new Uint8Array(5));c.enqueue(new Uint8Array(5));},cancel:overflowCancel});
  await expect(readVisualChunkBytes({url:'https://example.invalid/large.glb'},{maxInputBytes:8})).rejects.toMatchObject({code:'VISUAL_CHUNK_INPUT_LIMIT'});
  expect(overflowCancel).toHaveBeenCalledTimes(1);
});

it('enforces strict identity, actual length and immutable local bytes',async()=>{
  const data=new Uint8Array([1,2,3]);
  await expect(readVisualChunkBytes({data},{requireIntegrity:true})).rejects.toMatchObject({code:'VISUAL_CHUNK_INTEGRITY_REQUIRED'});
  await expect(readVisualChunkBytes({data,bytes:4,sha256:sha(data)},{requireIntegrity:true})).rejects.toMatchObject({code:'VISUAL_CHUNK_LENGTH_MISMATCH'});
  const result=await readVisualChunkBytes({data,bytes:3,sha256:sha(data)},{requireIntegrity:true});
  result[0]=0;expect(data[0]).toBe(1);
});

it('rejects external GLB resources and decode expansion before invoking a decoder',()=>{
  expect(()=>preflightVisualGLB(glbHeader({asset:{version:'2.0'},buffers:[{uri:'outside.bin'}]}),4096)).toThrow('EXTERNAL_RESOURCE_FORBIDDEN');
  const view={byteLength:120000000,extensions:{EXT_meshopt_compression:{count:10000000,byteStride:12}}};
  expect(()=>preflightVisualGLB(glbHeader({asset:{version:'2.0'},bufferViews:[view]}),4096)).toThrow('VISUAL_CHUNK_DECODE_LIMIT');
  expect(()=>preflightVisualGLB(glbHeader({asset:{version:'2.0'},accessors:[{type:'VEC3',componentType:5126,count:100000000}]}),4096)).toThrow('VISUAL_CHUNK_DECODE_LIMIT');
});

it('fills the final encoded buffer from chunked known-length bodies and rejects length mismatch',async()=>{
  const data=new Uint8Array([1,2,3,4,5,6]);
  const response=()=>new Response(new ReadableStream({start(controller){
    controller.enqueue(data.subarray(0,2));controller.enqueue(data.subarray(2));controller.close();
  }}));
  vi.stubGlobal('fetch',vi.fn(async()=>response()));
  await expect(readVisualChunkBytes({url:'https://example.invalid/detail.glb',bytes:6,sha256:sha(data)},{requireIntegrity:true,maxInputBytes:8})).resolves.toEqual(data);
  await expect(readVisualChunkBytes({url:'https://example.invalid/detail.glb',bytes:7},{maxInputBytes:8})).rejects.toMatchObject({code:'VISUAL_CHUNK_LENGTH_MISMATCH'});
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(data,{headers:{'content-length':'5'}})));
  await expect(readVisualChunkBytes({url:'https://example.invalid/detail.glb'},{maxInputBytes:8})).rejects.toMatchObject({code:'VISUAL_CHUNK_LENGTH_MISMATCH'});
});
