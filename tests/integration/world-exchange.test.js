import {it,expect} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {proveWorldExchange} from '../../examples/world-exchange/proof.mjs';

it('exchanges owner-pinned authored devices between two independent live worlds and restores each canonical clock',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'agentscape-content-exchange-'));
  try{
    const proof=await proveWorldExchange(directory);
    expect(proof).toMatchObject({sourceUnchanged:true,rejectedTransfersPreservedWorld:true,oldReceiptRejected:true,restoredWithoutGrant:true,independentWorlds:true});
    console.log('world-exchange-proof',JSON.stringify(proof));
  }finally{await rm(directory,{recursive:true,force:true});}
},120000);
