import { expect,it } from 'vitest';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { TransferStore } from '../../apps/mcp-server/TransferStore.js';

it('deduplicates concurrent identical world blocks within the disk budget',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'world-quota-'));
 const store=await new TransferStore(root,{maxDiskBytes:4}).initialize();
 try{
  const archive=await store.worldStorage();
  const data=Buffer.from('test');
  const refs=await Promise.all([archive.storage.put(data),archive.storage.put(data)]);
  expect(refs[0]).toEqual(refs[1]);
  expect(store.bytes).toBe(4);
  expect(await archive.storage.read(refs[0])).toEqual(new Uint8Array(data));
  await Promise.all([archive.dispose(),archive.dispose()]);
  expect(store.bytes).toBe(0);
 }finally{await store.close();await rm(root,{recursive:true,force:true});}
});
