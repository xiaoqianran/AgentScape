import { it, expect } from 'vitest';
import { mkdtemp, rm, readdir, open, stat, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorldStorage, WORLD_BLOCK_BYTES, hashBytes } from '../../application/scene/WorldStorage.js';
import { WorldDiskStorage } from '../../apps/shared/node/WorldDiskStorage.js';
import { exportWorldArchive, importWorldArchive } from '../../application/scene/WorldArchive.js';

it('streams a >64 MiB resource through disk, deduplicates, closes and restores without whole-file reads', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'agentscape-world-blocks-'));
  try {
    const storage = new WorldStorage(await new WorldDiskStorage(path.join(directory, 'source')).initialize());
    async function* resource() {
      for (let i = 0; i < 70; i++) { const bytes = new Uint8Array(WORLD_BLOCK_BYTES); bytes.fill(i); yield bytes; }
    }
    const ref = await storage.putResource(resource(), { format: 'test/binary' });
    const count = (await readdir(path.join(directory, 'source'))).length;
    expect(await storage.putResource(resource(), { format: 'test/binary' })).toEqual(ref);
    expect((await readdir(path.join(directory, 'source'))).length).toBe(count);
    const root = await storage.putNode('world', { schema: 'agentscape.world', version: 1 }, [ref]);
    const archivePath = path.join(directory, 'world.asworld');
    const writer = await open(archivePath, 'wx');
    try { await exportWorldArchive(storage, root, { write: bytes => writer.writeFile(bytes) }); }
    finally { await writer.close(); }
    expect((await stat(archivePath)).size).toBeGreaterThan(64 * 1024 * 1024);
    const reopened = new WorldStorage(await new WorldDiskStorage(path.join(directory, 'restored')).initialize());
    const imported = await importWorldArchive(reopened, createReadStream(archivePath, { highWaterMark: 65536 }));
    expect(imported.root).toEqual(root);
    let size = 0, index = 0;
    for await (const bytes of reopened.resource(ref)) {
      expect(bytes.length).toBeLessThanOrEqual(WORLD_BLOCK_BYTES);
      expect(bytes[0]).toBe(index++); size += bytes.length;
    }
    expect(size).toBe(70 * WORLD_BLOCK_BYTES);
    await writeFile(path.join(directory, 'restored', ref.hash), 'corrupt');
    await expect(reopened.node(ref)).rejects.toThrow('WORLD_SIZE_MISMATCH');
    expect((await storage.node(ref)).data.size).toBe(size);
  } finally { await rm(directory, { recursive: true, force: true }); }
}, 120000);

it('rejects unsafe paths, oversized chunks, invalid archives and cancellation', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'agentscape-world-invalid-'));
  try {
    const storage = new WorldStorage(await new WorldDiskStorage(directory).initialize());
    await expect(storage.read({ hash: '../escape', bytes: 1 })).rejects.toThrow('WORLD_HASH_INVALID');
    await expect(storage.put(new Uint8Array(WORLD_BLOCK_BYTES + 1))).rejects.toThrow('WORLD_BLOCK_BUDGET');
    const controller = new AbortController(); controller.abort();
    await expect(storage.put(new Uint8Array(), { signal: controller.signal })).rejects.toThrow('WORLD_CANCELLED');
    async function* bad() { yield new TextEncoder().encode('PKZIPxxx'); }
    await expect(importWorldArchive(storage, bad())).rejects.toThrow('WORLD_FORMAT_UNSUPPORTED');
    expect(await readdir(directory)).toEqual([]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it('captures all entity poses before asynchronous page consumption',async()=>{
  const {writeWorldDocument}=await import('../../application/scene/WorldDocument.js');
  const entities=[{assetId:'cup',pose:[1]},{assetId:'cup',pose:[2]}];
  const runtime={environment:{id:'test'},serializer:{serialize:()=>({}),objects:()=>entities},assetModule:{getManifest:()=>({source:{kind:'builtin'}})},exclusiveMutation:(_,op)=>op()};
  const poses=[];
  const storage={
    async writePages(kind,entries){
      for await(const entry of entries){
        if(kind==='entities'){poses.push(entry.pose[0]);entities[1].pose[0]=99;}
      }
      return null;
    },
    putNode(){}
  };
  await writeWorldDocument(runtime,storage);
  expect(poses).toEqual([1,2]);
});

function memoryBackend() {
  const blocks=new Map(), reads=[];
  return {
    blocks,reads,
    async read(hash) { reads.push(hash); return blocks.get(hash)?.slice(); },
    async write(hash,bytes) { blocks.set(hash,bytes.slice()); }
  };
}

it('uses the same SHA-256 addresses and streaming resource digest on native and portable backends',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'agentscape-world-digest-'));
  try {
    const native=new WorldStorage(await new WorldDiskStorage(directory).initialize());
    const portable=new WorldStorage(memoryBackend());
    const bytes=new Uint8Array(WORLD_BLOCK_BYTES);bytes.fill(37);
    const tail=new Uint8Array([3,7,11]);
    expect(native.hashBytes(bytes)).toBe(hashBytes(bytes));
    async function* chunks(){yield bytes;yield tail;}
    const nativeRef=await native.putResource(chunks());
    expect(nativeRef).toEqual(await portable.putResource(chunks()));
    const recovered=[];
    for await(const chunk of native.resource(nativeRef))recovered.push(chunk);
    expect(recovered).toEqual([bytes,tail]);
    // Same-size corruption must still be rejected, even for an existing CAS block.
    const ref=await native.put(tail);
    await writeFile(path.join(directory,ref.hash),new Uint8Array([0,0,0]));
    await expect(native.read(ref)).rejects.toThrow('WORLD_INTEGRITY_MISMATCH');
    await expect(native.put(tail)).rejects.toThrow('WORLD_INTEGRITY_MISMATCH');
  }finally{await rm(directory,{recursive:true,force:true});}
});

it('reads each archive graph block only once and rejects a mismatched hash before writing bytes',async()=>{
  const from=memoryBackend(), source=new WorldStorage(from);
  const child=await source.put(new Uint8Array([1,2,3]));
  const root=await source.putNode('world',{version:1},[child,child]);
  const frames=[];
  await exportWorldArchive(source,root,{write:async bytes=>frames.push(bytes.slice())});
  expect(from.reads).toEqual([root.hash,child.hash]);
  const to=memoryBackend(), destination=new WorldStorage(to);
  async function* archive(){yield* frames;}
  expect((await importWorldArchive(destination,archive())).root).toEqual(root);
  expect(to.reads).toEqual([root.hash,child.hash]);
  const broken=memoryBackend(), rejected=new WorldStorage(broken);
  await expect(rejected.put(new Uint8Array([9,2,3]),{expectedHash:child.hash})).rejects.toThrow('WORLD_INTEGRITY_MISMATCH');
  expect(broken.blocks.size).toBe(0);
  const damaged=frames.map(bytes=>bytes.slice());damaged[5][0]^=1;
  async function* corruptArchive(){yield* damaged;}
  await expect(importWorldArchive(rejected,corruptArchive())).rejects.toThrow('WORLD_INTEGRITY_MISMATCH');
  expect(broken.blocks.size).toBe(0);
});
