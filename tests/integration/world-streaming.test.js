import {it,expect,vi} from 'vitest';
import {readFile,mkdtemp,rm,readdir,open,stat,writeFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WorldStorage,WORLD_BLOCK_BYTES,hashBlockBytes,hashBytes} from '../../application/scene/WorldStorage.js';
import {WorldDirectory} from '../../application/scene/WorldDirectory.js';
import {WorldDiskStorage} from '../../apps/shared/node/WorldDiskStorage.js';
import {MemoryWorldBlocks} from '../../application/scene/MemoryWorldBlocks.js';
import {exportWorldArchive,importWorldArchive} from '../../application/scene/WorldArchive.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {loadCreativeAsset} from '../../application/creative/CreativeAssets.js';
import {embeddedGLBImageBoundaries} from '../../foundation/EmbeddedGLB.js';

const makeScene=()=>openScene({
  assetModule:createAssetModule({volatile:true,manifestStore:null,libraryStore:null,gltfLoader:createHeadlessGLTFLoader()}),
  project:{schema:'agentscape.scene-project',schemaVersion:1,name:'Cross-world streaming',environment:{type:'builtin',id:'monument-hall'},objects:[]}
});
const stream=path=>createReadStream(path,{highWaterMark:32768});
async function archive(storage,root,file,options={}) {
  const writer=await open(file,'wx');
  try {return await exportWorldArchive(storage,root,{write:bytes=>writer.writeFile(bytes)},options);}
  finally {await writer.close();}
}
async function resourceOf(storage,root) {
  const doc=(await storage.node(root)).data;
  for await(const page of storage.pages(doc.assets,'assets')) {
    const asset=page.find(item=>!item.builtin);
    if(asset)return asset.resource;
  }
  throw new Error('No external asset');
}
async function collect(source) {
  const chunks=[];
  for await(const chunk of source)chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

it('transfers a changed world using only new blocks and reads a true range of an existing textured GLB',async()=>{
  installHeadlessAssetIO();
  const directory=await mkdtemp(join(tmpdir(),'agentscape-world-delta-'));
  let source,target;
  try {
    source=await makeScene();target=await makeScene();
    const asset=await loadCreativeAsset('poly-haven/rock-moss-set-01',{readBytes:resource=>readFile(new URL('../../public'+resource.url,import.meta.url))});
    await source.addModel({id:'rocks',asset,level:'visual',position:[3,0,0]});
    const backend=await new WorldDiskStorage(join(directory,'source')).initialize();
    const reads=[], original=backend.read.bind(backend);
    backend.read=async(hash,length)=>{reads.push({hash,length});return original(hash,length);};
    const storage=new WorldStorage(backend);
    const a=(await source.exportWorld(storage,undefined,{name:'A'})).value;
    const resource=await resourceOf(storage,a);
    const firstFiles=new Set(await readdir(backend.directory));
    await source.setTransform({id:'rocks',transform:{position:[7,0,0]}});
    const b=(await source.exportWorld(storage,undefined,{name:'B'})).value;
    expect(a.hash).not.toBe(b.hash);
    expect(await resourceOf(storage,b)).toEqual(resource);
    const secondFiles=await readdir(backend.directory);
    expect(secondFiles.length-firstFiles.size).toBeLessThan(5);
    const descriptor=await storage.describeResource(resource);
    expect(descriptor.byteLength).toBeGreaterThan(WORLD_BLOCK_BYTES);
    const resourceBytes=await collect(storage.resource(resource));
    // Locate a non-first model block, whether fixed-size or image-aligned,
    // and read a genuine 1 KiB range wholly within it.
    const resourceBlocks=[], groups=[];let page=(await storage.node(resource)).data.blocks;
    while(page){const {data}=await storage.node(page);groups.push(data.blocks);page=data.previous;}
    for(const group of groups.reverse())resourceBlocks.push(...group);
    const index=resourceBlocks.findIndex((block,i)=>i>0&&block.bytes>100000);
    expect(index).toBeGreaterThan(0);
    const start=resourceBlocks.slice(0,index).reduce((sum,block)=>sum+block.bytes,0)+33,endExclusive=start+1024;
    const rawHashes=new Set(resourceBlocks.map(block=>block.hash));
    reads.length=0;
    const range=await collect(storage.resourceRange(resource,{start,endExclusive}));
    expect(range.equals(resourceBytes.subarray(start,endExclusive))).toBe(true);
    const rawReads=reads.filter(read=>rawHashes.has(read.hash));
    expect(rawReads).toHaveLength(1);
    expect(rawReads[0].length).toBeLessThan(descriptor.byteLength);
    const rangeBytesFetched=rawReads.reduce((total,item)=>total+item.length,0);
    const fullPath=join(directory,'a.asworld'),nextPath=join(directory,'b.asworld'),deltaPath=join(directory,'b.delta.asworld');
    const full=await archive(storage,a,fullPath);
    const next=await archive(storage,b,nextPath);
    reads.length=0;
    const delta=await archive(storage,b,deltaPath,{baseRoot:a});
    expect(delta.baseRoot).toEqual(a);
    expect(delta.blocks).toBeLessThan(next.blocks);
    expect(reads.filter(item=>rawHashes.has(item.hash))).toEqual([]);
    const fullBytes=(await stat(fullPath)).size,nextBytes=(await stat(nextPath)).size,deltaBytes=(await stat(deltaPath)).size;
    expect(deltaBytes).toBeLessThan(nextBytes/10);
    const destination=new WorldStorage(await new WorldDiskStorage(join(directory,'destination')).initialize());
    expect((await importWorldArchive(destination,stream(fullPath))).version).toBe(1);
    const imported=await importWorldArchive(destination,stream(deltaPath));
    expect(imported).toMatchObject({version:2,root:b,baseRoot:a});
    expect((await readdir(destination.backend.directory)).length).toBe(full.blocks+delta.blocks);
    const receipt=await target.importWorld(destination,stream(deltaPath),{active:'none',gltfLoader:createHeadlessGLTFLoader()});
    expect(receipt.status).toBe('succeeded');
    const runtime=managedHostWorld(target);
    expect(runtime.store.get('rocks').active).toBe(false);
    await runtime.setObjectActive('rocks',true);
    expect(runtime.store.get('rocks').object.position.toArray()).toEqual([7,0,0]);
    expect((await collect(destination.resource(resource))).equals(resourceBytes)).toBe(true);
    // Also exercise the public scene export path, which captures the real
    // Runtime before handing the baseRoot option to the streaming writer.
    const publicPath=join(directory,'public.delta.asworld'), publicWriter=await open(publicPath,'wx');
    let direct;
    try {direct=await source.exportWorld(storage,{write:bytes=>publicWriter.writeFile(bytes)},{name:'B',baseRoot:a});}
    finally {await publicWriter.close();}
    expect(direct.status).toBe('succeeded');
    const directHeader=await importWorldArchive(destination,stream(publicPath));
    expect(directHeader).toMatchObject({version:2,root:direct.value,baseRoot:a});
    expect((await stat(publicPath)).size).toBeLessThan(nextBytes/10);
    const blank=new WorldStorage(new MemoryWorldBlocks());
    await expect(importWorldArchive(blank,stream(deltaPath))).rejects.toBeTruthy();
    // Every omitted dependency must still be hash-valid in the actual receiver.
    await writeFile(join(destination.backend.directory,rawReads[0].hash),Buffer.alloc(rawReads[0].length));
    await expect(importWorldArchive(destination,stream(deltaPath))).rejects.toThrow('WORLD_INTEGRITY_MISMATCH');
    console.log('world-stream-evidence',JSON.stringify({assetBytes:descriptor.byteLength,rangeBytes:range.length,rangeBytesFetched,fullBytes,nextBytes,deltaBytes,baseBlocks:full.blocks,newBlocks:delta.blocks,diskFilesBefore:firstFiles.size,diskFilesAfter:secondFiles.length,
      reductionPercent:100*(1-deltaBytes/nextBytes)}));
  } finally {target?.close();source?.close();await rm(directory,{recursive:true,force:true});}
},60000);

it('validates byte ranges, empty resources, cancellation and whole-resource digest without reading unrelated data',async()=>{
  const storage=new WorldStorage(new MemoryWorldBlocks());
  const chunk=new Uint8Array(WORLD_BLOCK_BYTES);chunk.fill(51);
  const tail=new Uint8Array([4,8,16,32]);
  const ref=await storage.putResource([chunk,tail]);
  expect(await collect(storage.resourceRange(ref,{start:WORLD_BLOCK_BYTES-2,endExclusive:WORLD_BLOCK_BYTES+2}))).toEqual(Buffer.from([51,51,4,8]));
  expect((await collect(storage.resourceRange(ref,{start:7,endExclusive:7}))).length).toBe(0);
  await expect(collect(storage.resourceRange(ref,{start:-1}))).rejects.toThrow('WORLD_RANGE_INVALID');
  await expect(collect(storage.resourceRange(ref,{endExclusive:WORLD_BLOCK_BYTES+5}))).rejects.toThrow('WORLD_RANGE_INVALID');
  const empty=await storage.putResource([]);
  expect((await collect(storage.resourceRange(empty))).length).toBe(0);
  const {data,refs}=await storage.node(ref);
  const invalid=await storage.putNode('resource',{...data,sha256:'0'.repeat(64)},refs);
  expect(await collect(storage.resourceRange(invalid,{start:WORLD_BLOCK_BYTES,endExclusive:WORLD_BLOCK_BYTES+1}))).toEqual(Buffer.from([4]));
  await expect(collect(storage.resourceRange(invalid))).rejects.toThrow('WORLD_RESOURCE_INTEGRITY');
  const cancel=new AbortController();cancel.abort();
  await expect(collect(storage.resourceRange(ref,{signal:cancel.signal}))).rejects.toThrow('WORLD_CANCELLED');
});

it('reuses a verified immutable OPFS block without a second write and refuses damaged existing content',async()=>{
  const files=new Map();let writes=0;
  const directory={
    async getFileHandle(hash,{create=false}={}) {
      if(!create&&!files.has(hash))throw Object.assign(new Error('Missing'),{name:'NotFoundError'});
      return {
        async getFile(){const bytes=files.get(hash);return new Blob([bytes]);},
        async createWritable(){let content;return {async write(bytes){writes++;content=bytes.slice();},async close(){files.set(hash,content);},async abort(){}};}
      };
    }
  };
  const storage=new WorldStorage(new WorldDirectory(directory));
  const bytes=new Uint8Array([1,4,9]);
  const ref=await storage.put(bytes);
  expect(await storage.put(bytes)).toEqual(ref);
  expect(writes).toBe(1);
  files.set(ref.hash,new Uint8Array([9,4,1]));
  await expect(storage.put(bytes)).rejects.toThrow('WORLD_INTEGRITY_MISMATCH');
  expect(writes).toBe(1);
});

it('requires all non-base blocks in a delta even if a receiver has unrelated cached content',async()=>{
  const source=new WorldStorage(new MemoryWorldBlocks());
  const old=await source.put(new Uint8Array([1,2,3]));
  const fresh=await source.put(new Uint8Array([4,5,6]));
  const a=await source.putNode('world',{name:'A'},[old]);
  const b=await source.putNode('world',{name:'B'},[old,fresh]);
  const frames=[];
  await exportWorldArchive(source,a,{write:bytes=>frames.push(bytes.slice())});
  const receiver=new WorldStorage(new MemoryWorldBlocks());
  async function* streamFrames(chunks){yield* chunks;}
  await importWorldArchive(receiver,streamFrames(frames));
  await receiver.put(new Uint8Array([4,5,6]));
  const delta=[];
  await exportWorldArchive(source,b,{write:bytes=>delta.push(bytes.slice())},{baseRoot:a});
  // Remove the complete framed dependency, leaving the receiver's unrelated
  // cached copy untouched. Only declared base graph content may be omitted.
  const index=delta.findIndex((bytes,i)=>i>=4&&(i-4)%3===0&&JSON.parse(new TextDecoder().decode(bytes)).hash===fresh.hash);
  expect(index).toBeGreaterThan(3);
  const missing=[...delta.slice(0,index-1),...delta.slice(index+2)];
  await expect(importWorldArchive(receiver,streamFrames(missing))).rejects.toThrow('WORLD_DEPENDENCY_MISSING');
  expect((await importWorldArchive(receiver,streamFrames(delta))).root).toEqual(b);
  await expect(exportWorldArchive(source,b,{write(){}},{linked:true,baseRoot:a})).rejects.toThrow('WORLD_DELTA_OPTIONS');
});


it('preserves opt-in reusable section boundaries with unchanged resource bytes and range reads',async()=>{
  const storage=new WorldStorage(new MemoryWorldBlocks());
  const shared=new Uint8Array(32768);shared.fill(81);
  const aChunks=[new Uint8Array([1,2]),shared,new Uint8Array([3])];
  const bChunks=[new Uint8Array([9,8,7,6]),new Uint8Array(),shared,new Uint8Array([3,4])];
  const a=await storage.putResource(aChunks,{preserveChunks:true});
  const b=await storage.putResource(bChunks,{preserveChunks:true});
  const blockRefs=async ref=>(await storage.node((await storage.node(ref)).data.blocks)).data.blocks;
  const first=await blockRefs(a), second=await blockRefs(b);
  expect(first.length).toBe(3);expect(second.length).toBe(3);
  expect(first[1]).toEqual(second[1]);
  const aBytes=Buffer.concat(aChunks),bBytes=Buffer.concat(bChunks);
  expect(await collect(storage.resource(a))).toEqual(aBytes);
  expect(await collect(storage.resource(b))).toEqual(bBytes);
  expect((await storage.describeResource(a)).sha256).toBe(storage.hashBytes(aBytes));
  expect(await collect(storage.resourceRange(b,{start:2,endExclusive:8}))).toEqual(bBytes.subarray(2,8));
  // The default remains independent of producer boundaries.
  expect(await storage.putResource(bChunks)).toEqual(await storage.putResource([bBytes]));
  await expect(storage.putResource([new Uint8Array(WORLD_BLOCK_BYTES+1)],{preserveChunks:true})).rejects.toThrow('WORLD_SOURCE_CHUNK_BUDGET');
});

it('shares actual JPEG bytes between two GLBs with different binary offsets',async()=>{
  const image=await readFile(new URL('../../public/assets/creative/rock-wall-08-1k/normalGL.jpg',import.meta.url));
  const glb=offset=>{
    const binLength=Math.ceil((offset+image.length)/4)*4;
    const json=Buffer.from(JSON.stringify({asset:{version:'2.0'},buffers:[{byteLength:binLength}],
      bufferViews:[{buffer:0,byteOffset:offset,byteLength:image.length}],images:[{bufferView:0,mimeType:'image/jpeg'}]}));
    const jsonLength=Math.ceil(json.length/4)*4,binStart=20+jsonLength+8;
    const bytes=Buffer.alloc(binStart+binLength);
    bytes.writeUInt32LE(0x46546c67,0);bytes.writeUInt32LE(2,4);bytes.writeUInt32LE(bytes.length,8);
    bytes.writeUInt32LE(jsonLength,12);bytes.writeUInt32LE(0x4e4f534a,16);
    bytes.fill(32,20,20+jsonLength);json.copy(bytes,20);
    bytes.writeUInt32LE(binLength,binStart-8);bytes.writeUInt32LE(0x004e4942,binStart-4);
    image.copy(bytes,binStart+offset);
    return bytes;
  };
  const a=glb(4),b=glb(4096);
  const store=new Map();
  const storage=new WorldStorage({async write(hash,bytes){if(!store.has(hash))store.set(hash,bytes.slice());},
    async read(hash){return store.get(hash).slice();}});
  const chunks=bytes=>{
    const ends=embeddedGLBImageBoundaries(bytes),parts=[];
    for(let i=1;i<ends.length;i++)for(let at=ends[i-1];at<ends[i];at+=WORLD_BLOCK_BYTES)parts.push(bytes.subarray(at,Math.min(ends[i],at+WORLD_BLOCK_BYTES)));
    return parts;
  };
  const pa=chunks(a),pb=chunks(b);
  expect(pa[1]).toEqual(pb[1]);expect(pa[2]).toEqual(pb[2]);
  const ra=await storage.putResource(pa,{preserveChunks:true});
  const rb=await storage.putResource(pb,{preserveChunks:true});
  expect(await collect(storage.resource(ra))).toEqual(a);
  expect(await collect(storage.resource(rb))).toEqual(b);
  expect([...store.values()].reduce((sum,bytes)=>sum+bytes.length,0)).toBeLessThan(a.length+b.length-image.length/2);
});

it('verifies arriving raw blocks in the stream and avoids a redundant raw readback',async()=>{
  const source=new WorldStorage(new MemoryWorldBlocks());
  const raw=new Uint8Array(32768).fill(41),ref=await source.put(raw);
  const root=await source.putNode('world',{name:'inline verification'},[ref]);
  const archive=[];
  await exportWorldArchive(source,root,{async write(bytes){archive.push(bytes.slice());}});
  const backend=new MemoryWorldBlocks(),reads=[],read=backend.read.bind(backend);
  backend.read=async(hash,length)=>{reads.push(hash);return read(hash,length);};
  const storage=new WorldStorage(backend);
  async function* frames(values){yield* values;}
  // SHA is checked on each received frame and metadata edges are verified.
  expect((await importWorldArchive(storage,frames(archive))).root).toEqual(root);
  expect(reads).not.toContain(ref.hash);
  // Actual reads are not trusted blindly after ingest.
  expect(await storage.read(ref)).toEqual(raw);
  expect(reads).toContain(ref.hash);
  const altered=archive.map(bytes=>bytes.slice()),index=altered.findIndex(bytes=>bytes.length===raw.length);
  altered[index][10]^=1;
  await expect(importWorldArchive(new WorldStorage(new MemoryWorldBlocks()),frames(altered))).rejects.toThrow('WORLD_INTEGRITY_MISMATCH');
});

it('native block SHA and portable fallback produce the identical content address',async()=>{
  const bytes=new Uint8Array(1003).fill(39),expected=hashBytes(bytes);
  const spy=vi.spyOn(globalThis.crypto.subtle,'digest');
  try {
    expect(await hashBlockBytes(bytes)).toBe(expected);
    expect(spy).toHaveBeenCalledWith('SHA-256',bytes);
    const storage=new WorldStorage(new MemoryWorldBlocks());
    const ref=await storage.put(bytes);
    expect(ref.hash).toBe(expected);
    expect(await storage.read(ref)).toEqual(bytes);
  } finally {spy.mockRestore();}
});

it('reuses a whole-resource proof only after full validation and still detects damaged blocks',async()=>{
  const backend=new MemoryWorldBlocks(),storage=new WorldStorage(backend);
  const raw=new Uint8Array(84321).fill(17);
  const ref=await storage.putResource([raw]);
  const original=storage.createDigest;let aggregates=0;
  storage.createDigest=()=>{aggregates++;return original();};
  const iterator=storage.resource(ref)[Symbol.asyncIterator]();
  await iterator.next();await iterator.return();
  expect(aggregates).toBe(1); // abandoned stream is not a whole-resource proof
  expect(await collect(storage.resource(ref))).toEqual(Buffer.from(raw));
  expect(aggregates).toBe(2);
  expect(await collect(storage.resource(ref))).toEqual(Buffer.from(raw));
  expect(await collect(storage.resourceRange(ref))).toEqual(Buffer.from(raw));
  expect(aggregates).toBe(2);
  const hash=storage.hashBytes(raw),read=backend.read.bind(backend);
  backend.read=async(key,length)=>key===hash?new Uint8Array(length):read(key,length);
  await expect(collect(storage.resource(ref))).rejects.toThrow('WORLD_INTEGRITY_MISMATCH');
  await expect(collect(storage.resourceRange(ref,{start:1,endExclusive:2}))).rejects.toThrow('WORLD_INTEGRITY_MISMATCH');
});
