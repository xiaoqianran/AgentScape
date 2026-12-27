import {it,expect} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {ownerSnapshotFile} from '../../apps/agent-host/OwnerSnapshotFile.mjs';

it('rolls over a full legacy checkpoint, preserves trades and rejects incomplete history',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'life-player-history-')),player={};
  const options={directory,worldId:'town',ownerId:'owner',principal:{},playerPrincipal:player,now:()=>1000};
  const open=serve=>withResidentShiftHost(options,serve);
  const disk=ownerSnapshotFile(directory,{kind:'life-resident-shifts',worldId:'town',actorId:'owner',maxBytes:1048576});
  const request=(host,expectedVersion)=>({id:randomUUID(),epoch:host.observe(player).epoch,expectedVersion});
  let walk,coffee;
  try{
    await open(async host=>{
      coffee=await host.coffee(player,request(host,0));
      walk=await host.walk(player,{...request(host,1),place:'shop'});
    });
    const saved=await disk.read();
    delete saved.playerVersion;
    for(let i=2;i<256;i++)saved.playerRequests.push({...walk,id:randomUUID()});
    await disk.write(saved);
    await open(async host=>{
      expect(host.observe(player).playerVersion).toBe(256);
      await host.buyLamp(player,request(host,256));
      const v=host.observe(player);
      expect(v.playerVersion).toBe(257);
      expect(v.playerRequests).toHaveLength(129);
      expect(v.playerRequests[0]).toEqual(coffee);
      expect(v.playerRequests.some(r=>r.id===walk.id)).toBe(false);
    });
    await open(async host=>{
      const v=host.observe(player),retry={epoch:v.epoch,id:walk.id,expectedVersion:1};
      expect(await host.walk(player,{...retry,place:walk.place})).toEqual(walk);
      await expect(host.walk(player,{...retry,place:'home'})).rejects.toThrow('LIFE_PLAYER_REQUEST_CONFLICT');
      await expect(host.coffee(player,retry)).rejects.toThrow('LIFE_PLAYER_REQUEST_CONFLICT');
      expect(await host.coffee(player,{...retry,id:coffee.id})).toEqual(coffee);
      await expect(host.walk(player,{...request(host,129),place:'home'})).rejects.toThrow('LIFE_PLAYER_VERSION_CONFLICT');
      expect(host.observe(player)).toEqual(v);
      await host.placeLamp(player,request(host,257));
    });
    await rm(join(directory,'player-walks'),{recursive:true});
    await expect(open(async()=>{})).rejects.toThrow('LIFE_SHIFT_BAD_CHECKPOINT');
  }finally{await rm(directory,{recursive:true,force:true});}
},60000);
