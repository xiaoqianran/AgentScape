import {expect,test} from 'vitest';
import {setImmediate} from 'node:timers/promises';
import {createServicePassage,A,B,END} from '../../examples/service-passage/world.js';
test('baseline simultaneous head-on routes in physical single lane',async()=>{
 const f=await createServicePassage(),api=f.host.scene;
 try{
 const a=api.interactActor({action:'navigate',actor:A,position:END[A]}),b=api.interactActor({action:'navigate',actor:B,position:END[B]});
 for(let i=0;i<3000&&[a,b].some(j=>api.getJob(j.id).status==='running');i++){api.step();if(i%12===0)await setImmediate();else await Promise.resolve();}
 const jobs=[a,b].map(j=>api.getJob(j.id));
 console.log('BASELINE',JSON.stringify({jobs:jobs.map(j=>({status:j.status,reason:j.result?.value?.reason,position:j.result?.value?.position})),proof:f.proof()}));
 expect(jobs.every(j=>j.status!=='running')).toBe(true);
 }finally{f.close();}
},30000);

test('authored passage waits in bays, completes both oppositely directed trips without overlap',async()=>{
 const f=await createServicePassage({traffic:true}),api=f.host.scene;
 try{
 const a=api.interactActor({action:'navigate',actor:A,position:END[A]}),b=api.interactActor({action:'navigate',actor:B,position:END[B]});
 let waited=0;
 for(let i=0;i<3000&&[a,b].some(j=>api.getJob(j.id).status==='running');i++){
   api.step();if(f.telemetry().movement.some(m=>m.phase==='waiting-passage'))waited++;
   if(i%12===0)await setImmediate();else await Promise.resolve();
 }
 const jobs=[a,b].map(j=>api.getJob(j.id));console.log('GATED',JSON.stringify({jobs:jobs.map(j=>({status:j.status,reason:j.result?.value?.reason})),waited,proof:f.proof()}));
 expect(jobs.map(j=>j.status)).toEqual(['succeeded','succeeded']);
 expect(f.proof()).toMatchObject({status:'world-accepted',verifiedCount:4,sharedTicks:0});
 expect(waited).toBeGreaterThan(10);
 }finally{f.close();}
},30000);

const chain=id=>({action:'navigate_route',actor:id,positions:[[0,0,0],END[id]]});
const step=async(api,n=1)=>{for(let i=0;i<n;i++){api.step();if(i%12===0)await setImmediate();else await Promise.resolve();}};
const drain=async(api,ids)=>{for(let i=0;i<3000&&ids.some(id=>api.getJob(id).status==='running');i++)await step(api);return ids.map(id=>api.getJob(id));};
test.each(['approach', 'inside'])('a redirect on the same passage keeps the waiting peer outside (%s)', async phase => {
  const f = await createServicePassage({traffic:true}), api = f.host.scene;
  let a, b;
  try {
    a = api.startActorMovement({actor:A, position:[0,0,0]});
    for (let i = 0; i < 150 && a.read().phase !== 'moving'; i++) await step(api);
    b = api.interactActor({action:'navigate', actor:B, position:END[B]});
    if (phase === 'inside') {
      for (let i = 0; i < 1000 && f.telemetry().entries[A] === null; i++) await step(api);
      expect(f.telemetry().entries[A]).not.toBeNull();
    } else {
      for (let i = 0; i < 1000 && a.read().position[2] < -3.6; i++) await step(api);
      expect(a.read().position[2]).toBeGreaterThan(-4);
      expect(f.telemetry().entries[A]).toBeNull();
    }
    expect(f.telemetry().movement[1].phase).toBe('waiting-passage');
    expect(a.redirect({expectedRevision:0, position:END[A]}).status).toBe('accepted');
    await step(api, 10);
    expect(f.telemetry().movement[1].phase).toBe('waiting-passage');
    const jobs = await drain(api, [a.id,b.id]);
    expect(jobs.map(j => j.status)).toEqual(['succeeded','succeeded']);
    expect(jobs[0].result.value).toMatchObject({target:END[A], revision:1});
    expect(f.proof()).toMatchObject({status:'world-accepted', sharedTicks:0});
    expect(f.host.world.locomotion.traffic.claims.size).toBe(0);
  } finally {
    const running = [a,b].filter(job => job && api.getJob(job.id).status === 'running');
    for (const job of running) api.cancelJob(job.id);
    await drain(api, running.map(job => job.id));
    f.close();
  }
}, 30000);
test('two role waypoint chains retain physical occupancy across the intermediate stop',async()=>{
 const f=await createServicePassage({traffic:true}),api=f.host.scene;
 try{
   const a=api.interactActor(chain(A)),b=api.interactActor(chain(B));
   const jobs=await drain(api,[a.id,b.id]);
   console.log('CHAIN',JSON.stringify({jobs:jobs.map(j=>({status:j.status,reason:j.result?.value?.reason,legs:j.result?.value?.legs})),proof:f.proof()}));
   expect(jobs.map(j=>j.status)).toEqual(['succeeded','succeeded']);
   for(const j of jobs)expect(j.result.value).toMatchObject({completedLegs:2,requestedLegs:2,verified:true});
   expect(f.proof()).toMatchObject({status:'world-accepted',verifiedCount:4,sharedTicks:0});
 }finally{f.close();}
},30000);
test('cancel inside: stationary occupant blocks peer, then exits and peer safely retries',async()=>{
 const f=await createServicePassage({traffic:true}),api=f.host.scene,w=f.host.world;
 try{
   const a=api.interactActor(chain(A));
   // Admit A first to deterministically own the corridor, while B waits in its bay.
   for(let i=0;i<150&&w.locomotion.status(A).status!=='moving';i++)await step(api);
   const b=api.interactActor(chain(B));
   for(let i=0;i<1000&&f.telemetry().entries[A]===null;i++)await step(api);
   expect(f.telemetry().entries[A]).not.toBeNull();
   await step(api,20);
   const before=w.physics.getPosition(B),stopped=w.physics.getPosition(A);
   expect(api.cancelJob(a.id).cancellationRequested).toBe(true);
   const jobs=await drain(api,[a.id,b.id]);
   expect(jobs.map(j=>j.status),JSON.stringify(jobs)).toEqual(['cancelled','failed']);
   expect(jobs[1].result.value.reason).toBe('PASSAGE_OCCUPIED');
   expect(Math.hypot(...w.physics.getPosition(A).map((n,i)=>n-stopped[i]))).toBeLessThan(.08);
   expect(Math.hypot(...w.physics.getPosition(B).map((n,i)=>n-before[i]))).toBeLessThan(.08);
   expect(f.telemetry().sharedTicks).toBe(0);
   // Occupancy, not stale task ownership, protects the gate; the occupant
   // is allowed to evacuate and the other actor can subsequently retry.
   const evac=api.interactActor({action:'navigate',actor:A,position:END[A]});
   expect((await drain(api,[evac.id]))[0].status).toBe('succeeded');
   const retry=api.interactActor(chain(B));
   expect((await drain(api,[retry.id]))[0].status).toBe('succeeded');
   expect(f.proof()).toMatchObject({status:'world-accepted',verifiedCount:4,sharedTicks:0});
 }finally{f.close();}
},30000);
test('cancel queued route chain without interrupting the moving gate owner',async()=>{
 const f=await createServicePassage({traffic:true}),api=f.host.scene,w=f.host.world;
 try{
   const a=api.interactActor(chain(A));
   for(let i=0;i<150&&w.locomotion.status(A).status!=='moving';i++)await step(api);
   const b=api.interactActor(chain(B));
   for(let i=0;i<150&&w.locomotion.status(B).phase!=='waiting-passage';i++)await step(api);
   expect(w.locomotion.status(B).phase).toBe('waiting-passage');
   const before=w.physics.getPosition(B);
   expect(api.cancelJob(b.id).cancellationRequested).toBe(true);
   const jobs=await drain(api,[a.id,b.id]);
   expect(jobs.map(j=>j.status)).toEqual(['succeeded','cancelled']);
   expect(jobs[0].result.value.completedLegs).toBe(2);
   expect(jobs[1].result.value.completedLegs).toBe(0);
   expect(Math.hypot(...w.physics.getPosition(B).map((n,i)=>n-before[i]))).toBeLessThan(.08);
   expect(f.telemetry().sharedTicks).toBe(0);
 }finally{f.close();}
},30000);

test('bounded route chain retains a native held parcel and final anchor verification',async()=>{
 const {createParallelDepot,A:loader}=await import('../../examples/parallel-depot/world.js');
 const f=await createParallelDepot(),api=f.host.scene,w=f.host.world;
 try{
   const pickup=api.interactActor({action:'invoke',actor:loader,target:'west-parcel',name:'pickup',source:'native-physics',args:{}});
   expect((await drain(api,[pickup.id]))[0].status).toBe('succeeded');
   const route=api.interactActor({action:'navigate_route',actor:loader,positions:[[-4,0,0],[-3.5,0,1.4]]});
   const [job]=await drain(api,[route.id]);
   expect(job.status,JSON.stringify(job)).toBe('succeeded');
   expect(job.result.value).toMatchObject({verified:true,completedLegs:2,requestedLegs:2,heldId:'west-parcel'});
   expect(w.interactions.heldByAgent(loader)).toBe('west-parcel');
   const anchor=w.physics.anchorPose(loader,w.interactions.holdAnchor(loader)),held=w.physics.getPosition('west-parcel');
   expect(Math.hypot(...held.map((n,i)=>n-anchor.position[i]))).toBeLessThanOrEqual(.12);
 }finally{f.close();}
},30000);

test('an unrelated route remains concurrent while a peer queues at the passage',async()=>{
 const f=await createServicePassage({traffic:true}),api=f.host.scene,w=f.host.world;
 try{
   const C='room-technician';
   expect((await api.addModel({id:C,asset:'builtin://agent',position:[3.1,0,-5.7]})).status).toBe('succeeded');
   await step(api,10);
   const a=api.interactActor(chain(A));
   for(let i=0;i<150&&w.locomotion.status(A).status!=='moving';i++)await step(api);
   const b=api.interactActor(chain(B));
   for(let i=0;i<180&&w.locomotion.status(B).phase!=='waiting-passage';i++)await step(api);
   expect(w.locomotion.status(B).phase).toBe('waiting-passage');
   const c=api.interactActor({action:'navigate',actor:C,position:[1.4,0,-5.7]});
   const before=w.physics.getPosition(C);await step(api,35);
   expect(Math.hypot(...w.physics.getPosition(C).map((n,i)=>n-before[i]))).toBeGreaterThan(.3);
   expect(w.locomotion.status(B).phase).toBe('waiting-passage');
   expect(w.locomotion.status(A).status).toBe('moving');
   const jobs=await drain(api,[a.id,b.id,c.id]);expect(jobs.map(j=>j.status),JSON.stringify(jobs.map(j=>j.result?.value?.reason))).toEqual(['succeeded','succeeded','succeeded']);
   expect(f.proof()).toMatchObject({status:'world-accepted',verifiedCount:4,sharedTicks:0});
 }finally{f.close();}
},30000);
