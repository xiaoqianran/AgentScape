import { expect,it } from 'vitest';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { TransferStore } from '../../apps/mcp-server/TransferStore.js';

it('does not commit a part cancelled after the final chunk',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'transfer-cancel-'));
 const store=await new TransferStore(root).initialize();
 try{
  const upload=await store.create('owner',{bytes:4});
  const controller=new AbortController();
  async function* source(){yield Buffer.from('test');controller.abort();}
  await expect(store.part('owner',upload.id,source(),{signal:controller.signal})).rejects.toMatchObject({code:'TRANSFER_CANCELLED'});
  expect(store.metadata(store.get('owner',upload.id,'pending')).receivedBytes).toBe(0);
  expect(store.active).toBe(0);
  async function* retry(){yield Buffer.from('test');}
  const part=await store.part('owner',upload.id,retry());
  expect((await store.complete('owner',upload.id,[part.id])).bytes).toBe(4);
 }finally{await store.close();await rm(root,{recursive:true,force:true});}
});
