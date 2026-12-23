import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { mkdtemp, open, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { WorldStorage } from '../../application/scene/WorldStorage.js';
import { WorldDiskStorage } from '../../apps/shared/node/WorldDiskStorage.js';
import { A, B, createParallelDepot } from '../../examples/parallel-depot/world.js';

const identity={hostProjectId:'engine-scoreboard-depot',hostRevision:'fixture-v1',environmentId:'native-scene'};
const sides=['west','east'];
const actors=[A,B];
const parcelIds=[...sides.map(side=>side+'-parcel'),'shared-parcel'];
const millis=()=>performance.now();
const quantiles=values=>{
  const sorted=[...values].sort((a,b)=>a-b);
  const q=p=>sorted[Math.ceil(p*sorted.length)-1];
  return {samples:sorted.length,p50:q(.5),p95:q(.95),max:q(1)};
};
async function timed(run){
  const start=millis(), value=await run();
  return {value,ms:millis()-start};
}
async function stage(api,world,inputs){
  const durations=[],beginTick=world.simulation.tick, t=millis();
  const ids=inputs.map(input=>api.interactActor(input).id),admitMs=millis()-t;
  for(let i=0;i<1800&&ids.some(id=>api.getJob(id).status==='running');i++){
    const before=millis();api.step();durations.push(millis()-before);
    if(i%12===0)await setImmediate();else await Promise.resolve();
  }
  const completedMs=millis()-t, jobs=ids.map(id=>api.getJob(id));
  assert.ok(jobs.every(job=>job.status==='succeeded'&&job.result.verification.status==='verified'),
    JSON.stringify(jobs.map(job=>({status:job.status,diagnostics:job.result?.diagnostics}))));
  const ticks=world.simulation.tick-beginTick;
  assert.equal(ticks,durations.length);
  assert.ok(ticks>0);
  return {admitMs,completedMs,ticks,stepCpuMs:quantiles(durations),verified:jobs.length};
}
const pose=(world,ids)=>Object.fromEntries(ids.map(id=>[id,world.physics.getPosition(id)]));
function assertClose(expected,actual,tolerance){
  for(const [id,p] of Object.entries(expected))assert.ok(Math.hypot(...p.map((v,i)=>v-actual[id][i]))<tolerance,id);
}

const directory=await mkdtemp(join(tmpdir(),'agentscape-engine-scoreboard-'));
let source,target;
try{
  const startup=await timed(()=>createParallelDepot(identity));source=startup.value;
  const {world,scene:api}=source.host;
  const actorView=id=>world.agents.observe(id,{view:'actor'});
  const first=await timed(()=>actors.map(actorView));
  const visible=(views,label,index)=>views[index].observations.find(item=>item.label===label)?.id;
  const verifyViews=views=>{
    assert.deepEqual(views.map(v=>v.actorId),actors);
    assert.equal(visible(views,'粉色包裹',0),'west-parcel');
    assert.equal(visible(views,'绿色包裹',1),'east-parcel');
  };
  verifyViews(first.value);
  const warm=[];
  for(let i=0;i<25;i++){
    const t=millis(),views=actors.map(actorView);
    if(i)warm.push(millis()-t);
    verifyViews(views);
  }
  assert.equal(source.proof().status,'world-incomplete');
  const sharedBefore=pose(world,['shared-parcel']);
  const navigation=await stage(api,world,actors.map((actor,i)=>({action:'navigate',actor,position:[i===0?-4:4,0,1.9]})));
  const native=(name,suffix,args={})=>actors.map((actor,i)=>({action:'invoke',actor,target:sides[i]+'-'+suffix,name,source:'native-physics',args}));
  const pickup=await stage(api,world,native('pickup','parcel'));
  assert.deepEqual(actors.map(id=>world.interactions.heldByAgent(id)),parcelIds.slice(0,2));
  const placement=await stage(api,world,native('place','station',{surfaceId:'top'}));
  const completed=source.proof();
  assert.equal(completed.status,'world-accepted');
  assert.equal(completed.verifiedCount,8);
  assertClose(sharedBefore,pose(world,['shared-parcel']),.05);
  assert.ok(actors.every(id=>!world.interactions.heldByAgent(id)));
  const finalPose=pose(world,[...actors,...parcelIds]);
  const resources={managed:world.store.size,nativeBodies:world.snapshot().nativePhysics.bodies.length,
    colliders:world.physics.colliderRuntime.size,physics:world.physics.backend.identity};

  const before=new WorldStorage(await new WorldDiskStorage(join(directory,'writer-blocks')).initialize());
  const saved=await timed(()=>api.saveOverlay(before));
  const archive=join(directory,'world.asworld');
  const write=await timed(async()=>{
    const file=await open(archive,'wx');
    try{await api.exportOverlay(before,saved.value,{write:bytes=>file.writeFile(bytes)});await file.sync();}
    finally{await file.close();}
  });
  const archiveBytes=(await stat(archive)).size;
  source.close();source=null;
  const reopened=await timed(()=>createParallelDepot(identity));target=reopened.value;
  assert.equal(target.proof().status,'world-incomplete');
  const readerBlocks=await new WorldDiskStorage(join(directory,'reader-blocks')).initialize();
  const after=new WorldStorage(readerBlocks);
  const loaded=await timed(()=>target.host.scene.importOverlay(after,createReadStream(archive)));
  assert.deepEqual(loaded.value,saved.value);
  const restore=await timed(()=>target.host.scene.restoreOverlay(after,loaded.value));
  assertClose(finalPose,pose(target.host.world,[...actors,...parcelIds]),.005);
  const settle=await timed(()=>{for(let i=0;i<120;i++)target.host.scene.step();});
  const restoredChecks=target.proof().checks.slice(0,5);
  assert.ok(restoredChecks.every(check=>check.verified));
  assertClose(sharedBefore,pose(target.host.world,['shared-parcel']),.05);
  assert.ok(actors.every(id=>!target.host.world.interactions.heldByAgent(id)));
  const blocks=(await readdir(readerBlocks.directory)).length;
  target.close();target=null;
  console.log(JSON.stringify({startupMs:startup.ms,perception:{firstPairMs:first.ms,warmPairMs:quantiles(warm)},
    navigation,pickup,placement,resources,proof:{verified:completed.verifiedCount,
      overlapTicks:completed.overlapTicks,minActorDistance:completed.minDistance,sampledTicks:completed.sampleCount,
      checks:completed.checks.map(c=>c.id),finalPose},persistence:{archiveBytes,blocks,root:saved.value.hash,
      saveBlocksMs:saved.ms,writeArchiveMs:write.ms,openFreshHostMs:reopened.ms,readArchiveMs:loaded.ms,
      restoreMs:restore.ms,settle120TicksMs:settle.ms,restoredChecks:restoredChecks.map(c=>c.id)}}));
}finally{try{source?.close();}finally{try{target?.close();}finally{await rm(directory,{recursive:true,force:true});}}}
