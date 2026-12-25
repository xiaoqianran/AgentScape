import {it,expect} from 'vitest';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {openScene} from '../../application/scene/SceneFacade.js';
import {createDistrictProject} from '../../apps/life/district.js';
import {ownerScopeHash,ownerSnapshotFile} from '../../apps/agent-host/OwnerSnapshotFile.mjs';
import {withResidentClock} from '../../apps/life/domain/residents/ResidentClock.mjs';
import {pumpScene} from '../helpers/pumpScene.js';

const makeLegacy=async directory=>{
  const principal={},worldId='town',ownerId='owner';
  let legacy;
  await withResidentClock({directory,worldId,ownerId,principal,now:()=>1000,pollMs:0},async()=>{
    const scene=await openScene({project:createDistrictProject()});
    try{
      let steps=0;const job=await pumpScene(scene,scene.waitJob(scene.interactActor({actor:'life_player',action:'navigate',position:[7,0,.7]}).id),{maxSteps:6000,onTick:()=>steps++});
      expect(job.result.verification.status).toBe('verified');
      const position=scene.inspectPhysics({id:'life_player'}).position;
      const receipt={id:randomUUID(),place:'shop',status:'verified',jobId:job.id,position,steps};
      const bundle=(await scene.save()).value;
      // Actual pre-economy scene bundle and exact M4D v1 ledger shape: no required economy codec.
      await ownerSnapshotFile(directory,{kind:'life-resident-shifts',worldId,actorId:ownerId,maxBytes:1048576})
        .write({schema:'agentscape.life-shifts.v1',scope:ownerScopeHash(worldId,ownerId),bundle,receipts:[],playerRequests:[receipt]});
      legacy={position,receipt};
    }finally{scene.close();}
  });return legacy;
};

it.each(['before','precommit','after'])('host coffee survives a lost response %s commit with strictly durable actual outcomes',async when=>{
  const directory=await mkdtemp(join(tmpdir(),'life-host-coffee-')),workers=new Set();
  const player=randomUUID(),owner=randomUUID(),a=randomUUID(),b=randomUUID();
  async function launch(){
    const child=fork(fileURLToPath(new URL('../fixtures/life-resident-shift-host.mjs',import.meta.url)),[directory,'1000','1000000'],
      {execArgv:[],env:{...process.env,SHIFT_PLAYER:player,SHIFT_OWNER:owner,SHIFT_A:a,SHIFT_B:b},stdio:['ignore','ignore','inherit','ipc']});
    workers.add(child);const died=once(child,'exit').then(([code])=>{workers.delete(child);return code;});
    const first=await Promise.race([once(child,'message').then(([m])=>m),died.then(code=>({error:'host exit '+code}))]);
    if(first.error){await died;throw Error(first.error);}
    const call=async(op,body,auth=player)=>{
      const r=await fetch('http://127.0.0.1:'+first.port+'/'+op,{method:body?'POST':'GET',headers:{authorization:auth},body:body?JSON.stringify(body):undefined});
      return r.json();
    };
    return {child,died,call,stop:async()=>{child.send('stop');expect(await died).toBe(0);}};
  }
  try{
    const legacy=await makeLegacy(directory),first=await launch(),initial=await first.call('observe');
    expect(initial.positions.life_player).toEqual(legacy.position);expect(initial.playerRequests).toEqual([legacy.receipt]);
    expect(initial.economy).toMatchObject({orderStatus:'pending',stock:3,balance:0,supported:false,receipts:[]});
    const req={id:randomUUID(),epoch:initial.epoch,expectedVersion:1};
    expect((await first.call('coffee',req,owner)).error).toBe('LIFE_PLAYER_FORBIDDEN');
    expect((await first.call('coffee',req,a)).error).toBe('LIFE_PLAYER_FORBIDDEN');
    expect(await first.call('observe',null,a)).not.toHaveProperty('economy');
    expect((await first.call('coffee',{...req,id:legacy.receipt.id})).error).toBe('LIFE_PLAYER_REQUEST_CONFLICT');
    expect((await first.call('coffee',{...req,expectedVersion:0})).error).toBe('LIFE_PLAYER_VERSION_CONFLICT');
    first.child.send(when==='before'?'crash-when-coffee-started':when==='precommit'?'crash-before-coffee-rename':'crash-after-coffee');
    // Fixture kills the actual process after durably recording started, or after bundle+receipt write and before HTTP reply.
    const lost=first.call('coffee',req).then(()=>false,()=>true);
    expect(await first.died).toBe(when==='before'?91:when==='precommit'?93:92);expect(await lost).toBe(true);
    const fresh=await launch(),state=await fresh.call('observe');
    expect(state.epoch).not.toBe(initial.epoch);expect(state.playerRequests[0]).toEqual(legacy.receipt);
    expect((await fresh.call('coffee',req)).error).toBe('LIFE_PLAYER_STALE_SESSION');
    const recovered=await fresh.call('coffee',{...req,epoch:state.epoch});
    expect(recovered).toEqual(state.playerRequests[1]);
    if(when!=='after'){
      expect(recovered.status).toBe('unknown');expect(state.economy).toEqual(initial.economy);
      expect(state.positions).toEqual(initial.positions);
    }else{
      expect(recovered).toMatchObject({activity:'coffee',status:'verified',orderId:'morning_coffee',wage:{id:'wage:morning_coffee',amount:12}});
      expect(state.economy).toMatchObject({balance:12,stock:2,orderStatus:'completed',supported:true,objectId:recovered.objectId,receipts:[{id:'wage:morning_coffee',amount:12}]});
      expect(state.positions.life_player[0]).toBeCloseTo(1.55,0);
    }
    const another=await fresh.call('coffee',{...req,epoch:state.epoch,expectedVersion:2,id:randomUUID()});
    expect(another.error).toBe(when!=='after'?'LIFE_CAFE_REVIEW_REQUIRED':'LIFE_CAFE_ALREADY_COMPLETED');
    expect(await fresh.call('observe')).toMatchObject({playerRequests:state.playerRequests,economy:state.economy,positions:state.positions});
    if(when==='after'){
      const walked=await fresh.call('walk',{id:randomUUID(),epoch:state.epoch,expectedVersion:2,place:'home'});
      expect(walked.status).toBe('verified');expect((await fresh.call('observe')).economy).toEqual(state.economy);
      await fresh.stop();
      const last=await launch(),final=await last.call('observe');
      expect(final.economy).toEqual(state.economy);expect(final.positions.life_player).toEqual(walked.position);
      await last.stop();
    }else await fresh.stop();
  }finally{
    await Promise.all([...workers].map(async worker=>{const done=once(worker,'exit');worker.kill();await done;}));
    await rm(directory,{recursive:true,force:true});
  }
},60000);
