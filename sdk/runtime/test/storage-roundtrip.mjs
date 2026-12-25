import assert from 'node:assert/strict';
import { mkdtemp,open,readFile,writeFile,rm,lstat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHeadlessWorld } from 'agentscape3d-runtime';
import { WorldStorage,MemoryWorldBlocks,createWorldLock,importWorld,exportWorld,prepareWorld } from 'agentscape3d-runtime/storage';

// A test-only disk backend demonstrates the public read/write contract,
// not a second runtime, archive serializer, or SDK disk implementation.
const diskBackend=directory=>({
  async read(hash){return readFile(join(directory,hash));},
  async write(hash,bytes){
    const path=join(directory,hash);
    try {await writeFile(path,bytes,{flag:'wx'});}
    catch(error) {if(error.code!=='EEXIST')throw error;}
  }
});

export async function storageRoundtrip() {
  const dir=await mkdtemp(join(tmpdir(),'runtime-storage-'));
  const npm=await readFile('package-lock.json');
  const id='demo.caption';
  const source=createHeadlessWorld({extensionCodecs:[{id,version:1,parse:value=>({text:value.text})}]});
  const target=createHeadlessWorld({extensionCodecs:[{id,version:2,parse:value=>({label:value.label}),migrate:{1:value=>({label:value.text})}}]});
  const missing=createHeadlessWorld();
  try {
    await source.init();await target.init();await missing.init();
    await source.mutate('save cup',()=>source.commands.spawn('cup',{id:'delivered',position:[1,2,3]}));
    const draft=source.snapshot();draft.extensions={[id]:{version:1,required:true,state:{text:'North'}}};
    await source.restore(draft);
    const writer=await open(join(dir,'world.asworld'),'wx');
    let root;
    try{root=await exportWorld(source,new WorldStorage(new MemoryWorldBlocks()),{write:bytes=>writer.writeFile(bytes)});}finally{await writer.close();}
    source.dispose();
    await writeFile(join(dir,'agentscape.lock'),JSON.stringify(createWorldLock(root,npm)));
    const delivery={lock:JSON.parse(await readFile(join(dir,'agentscape.lock'),'utf8')),packageLock:npm};
    const storage=new WorldStorage(diskBackend(dir));
    await target.mutate('keep cup',()=>target.commands.spawn('cup',{id:'last-good'}));
    const before=target.snapshot(),rev=target.revision;
    await assert.rejects(importWorld(target,storage,createReadStream(join(dir,'world.asworld')),{delivery:{...delivery,packageLock:Buffer.concat([npm,Buffer.from('\n')])}}),{code:'WORLD_LOCK_DEPENDENCIES_MISMATCH'});
    assert.deepEqual(target.snapshot(),before);assert.equal(target.revision,rev);
    await importWorld(target,storage,createReadStream(join(dir,'world.asworld')),{delivery});
    assert.equal(target.snapshot().objects[0].id,'delivered');
    assert.deepEqual(target.snapshot().extensions[id].state,{label:'North'});
    assert.equal(target.snapshot().extensions[id].version,2);
    const savedBefore=missing.snapshot(),savedRev=missing.revision;
    const prepared=await prepareWorld(new WorldStorage(diskBackend(dir)),root,{delivery});
    assert.equal(prepared.summary.entities,1);
    await assert.rejects(prepared.commit(missing),{code:'SCENE_EXTENSION_UNSUPPORTED'});
    assert.deepEqual(missing.snapshot(),savedBefore);assert.equal(missing.revision,savedRev);
    console.log(JSON.stringify({storage:'passed',bytes:(await lstat(join(dir,'world.asworld'))).size,root:root.hash}));
  } finally {source.dispose();target.dispose();missing.dispose();await rm(dir,{recursive:true,force:true});}
}
await storageRoundtrip();
