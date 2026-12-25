import { it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, open, readFile, writeFile, rm } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { AgentScape, createWorldLock, verifyWorldLock, WorldStorage, MemoryWorldBlocks } from '../../sdk/engine/src/index.ts';
import { WorldDiskStorage } from '../../apps/shared/node/WorldDiskStorage.js';

const enc = value => new TextEncoder().encode(JSON.stringify(value));
const root = {kind:'world',hash:'a'.repeat(64),bytes:73};

it('binds exact npm v2/v3 lock bytes without copying URLs, dependency specs, tokens or workspace paths', () => {
  for (const lockfileVersion of [2,3]) {
    const npm = {lockfileVersion, packages:{
      '':{dependencies:{'local-display':'file:private-workspace','agentscape3d-engine':'^1.0.0'},
        optionalDependencies:{'optional-missing':'x'}},
      'node_modules/local-display':{link:true,resolved:'private-workspace'},
      'private-workspace':{version:'1.2.3'},
      'node_modules/agentscape3d-engine':{version:'1.1.0',resolved:'https://private.invalid/token'},
      'node_modules/w':{version:'0.5.0'},
    }};
    const bytes = enc(npm), lock = createWorldLock(root,bytes);
    expect(lock).toEqual({schema:'agentscape.world-lock',version:1,root,
      npm:{lockfileVersion,sha256:createHash('sha256').update(bytes).digest('hex'),direct:[
        {name:'agentscape3d-engine',version:'1.1.0'}, {name:'local-display',version:'1.2.3'}
      ]}});
    expect(JSON.stringify(lock)).not.toMatch(/private|token|file:|https:/);
    expect(createWorldLock(root,bytes)).toEqual(lock);
    expect(()=>verifyWorldLock(JSON.parse(JSON.stringify(lock)),root,bytes)).not.toThrow();
    expect(()=>verifyWorldLock({...lock,version:2},root,bytes)).toThrow('WORLD_LOCK_UNSUPPORTED');
    npm.packages['node_modules/w'].version='0.5.1';
    expect(()=>verifyWorldLock(lock,root,enc(npm))).toThrow('WORLD_LOCK_DEPENDENCIES_MISMATCH');
    lock.npm.direct.pop();
    expect(()=>verifyWorldLock(lock,root,bytes)).toThrow('WORLD_LOCK_DEPENDENCIES_MISMATCH');
  }
  for (const input of [null,enc('bad'),enc({lockfileVersion:1,packages:{}})])
    expect(()=>createWorldLock(root,input)).toThrow();
  expect(()=>createWorldLock({...root,kind:'resource'},enc({}))).toThrow('WORLD_LOCK_ROOT_INVALID');
  expect(()=>createWorldLock({...root,hash:[root.hash]},enc({}))).toThrow('WORLD_LOCK_ROOT_INVALID');
  expect(()=>createWorldLock({...root,hash:'z'.repeat(64)},enc({}))).toThrow('WORLD_HASH_INVALID');
});

it('isolates stored memory bytes and enforces the unique payload budget even for native Buffer inputs',async()=>{
  const backend = new MemoryWorldBlocks({maxBytes:2}), storage = new WorldStorage(backend);
  const bytes = Buffer.from([3,4]), ref = await storage.put(bytes);
  await storage.put(bytes);
  bytes[0]=99;
  const read = await storage.read(ref); read[1]=0;
  expect(Array.from(await storage.read(ref))).toEqual([3,4]);
  await expect(storage.put(Uint8Array.of(1))).rejects.toThrow('WORLD_STORAGE_BUDGET');
  await expect(backend.read(ref.hash,1)).rejects.toThrow('WORLD_SIZE_MISMATCH');
  await expect(storage.read({...ref,hash:[ref.hash]})).rejects.toThrow('WORLD_HASH_INVALID');
});

it('reopens a locked archive from disk in a fresh host and rejects drift before changing the live world',async()=>{
  const dir = await mkdtemp(join(tmpdir(),'agentscape-locked-world-'));
  const options={environment:'monument-hall',autoStart:false};
  let source, target;
  try {
    source = await AgentScape.open(options);
    await source.addModel({id:'delivered',asset:'builtin://cup',position:[2,1,0]});
    const npm = await readFile(new URL('../../package-lock.json',import.meta.url));
    const writer = await open(join(dir,'world.asworld'),'wx');
    let ref;
    try { ref=(await source.exportWorld(new WorldStorage(new MemoryWorldBlocks()),{write: bytes=>writer.writeFile(bytes)})).value; }
    finally { await writer.close(); }
    const lock = createWorldLock(ref,npm);
    await writeFile(join(dir,'agentscape.lock'),JSON.stringify(lock));
    source.close(); source=null;

    target = await AgentScape.open(options);
    await target.addModel({id:'last-good',asset:'builtin://cup',position:[-1,1,0]});
    const before=target.snapshot(), revision=target.getRevision();
    const deliver = JSON.parse(await readFile(join(dir,'agentscape.lock'),'utf8'));
    const disk = new WorldStorage(await new WorldDiskStorage(join(dir,'blocks')).initialize());
    const load = (lock,packageLock) => target.importWorld(disk,createReadStream(join(dir,'world.asworld')),
      {delivery:{lock,packageLock},active:'none'});
    await expect(load(deliver,Buffer.concat([npm,Buffer.from('\n')]))).rejects.toThrow('WORLD_LOCK_DEPENDENCIES_MISMATCH');
    await expect(load({...deliver,root:{...ref,hash:'b'.repeat(64)}},npm)).rejects.toThrow('WORLD_LOCK_ROOT_MISMATCH');
    expect(target.getRevision()).toBe(revision);
    expect(target.snapshot().objects).toEqual(before.objects);
    await load(deliver,npm);
    expect(target.snapshot().objects.map(o=>o.id)).toEqual(['delivered']);
    const reopened = new WorldStorage(await new WorldDiskStorage(join(dir,'blocks')).initialize());
    const prepared = await target.prepareWorld(reopened,ref,{delivery:{lock:deliver,packageLock:npm},active:'none'});
    try {expect(prepared.summary.entities).toBe(1);} finally {prepared.dispose();}
  } finally {source?.close();target?.close();await rm(dir,{recursive:true,force:true});}
});
