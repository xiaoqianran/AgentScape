import {expect,test} from 'vitest';
import {setImmediate} from 'node:timers/promises';
import {createParallelDepot,A,B} from '../../examples/parallel-depot/world.js';
const nav=(actor,position)=>({action:'navigate',actor,position});
const pick=(actor,target)=>({action:'invoke',actor,target,name:'pickup',source:'native-physics',args:{}});
const place=(actor,target)=>({action:'invoke',actor,target,name:'place',source:'native-physics',args:{surfaceId:'top'}});
const tick=async(api,n=1)=>{for(let i=0;i<n;i++){api.step();if(i%12===0)await setImmediate();else await Promise.resolve();}};
const drain=async(api,ids)=>{for(let i=0;i<3600&&ids.some(id=>api.getJob(id).status==='running');i++)await tick(api);return ids.map(id=>api.getJob(id));};
test('two independent parcels move and settle in the same physical ticks, one atomic history group per batch',async()=>{
  const f=await createParallelDepot(),api=f.host.scene,w=f.host.world;
  try{
    const before=w.history.undoStack.length;
    const a=api.interactActor(pick(A,'west-parcel')),b=api.interactActor(pick(B,'east-parcel'));
    expect(api.getJob(a.id).status).toBe('running');expect(api.getJob(b.id).status).toBe('running');
    expect(()=>api.interactActor(nav(A,[-4,0,1]))).toThrow('SCENE_BUSY');
    expect(()=>api.interact(nav(A,[-4,0,1]))).toThrow('SCENE_BUSY');
    expect(()=>api.verify()).toThrow('SCENE_BUSY');
    const grabbed=await drain(api,[a.id,b.id]);
    expect(grabbed.map(j=>j.result.verification.status),JSON.stringify(grabbed)).toEqual(['verified','verified']);
    expect(w.interactions.heldByAgent(A)).toBe('west-parcel');expect(w.interactions.heldByAgent(B)).toBe('east-parcel');
    expect(w.history.undoStack.length).toBe(before+1);
    expect(f.telemetry().overlapTicks).toBeGreaterThan(15);
    const p=api.interactActor(place(A,'west-station')),q=api.interactActor(place(B,'east-station'));
    const placed=await drain(api,[p.id,q.id]);
    expect(placed.map(j=>j.result.verification.status),JSON.stringify(placed)).toEqual(['verified','verified']);
    expect(f.proof()).toMatchObject({status:'world-accepted',verifiedCount:8});
    expect(w.history.undoStack.length).toBe(before+2);
    expect(w.agents.status().reservations).toEqual([]);
    const p0=f.proof();console.log('parallel depot',JSON.stringify({verifiedCount:p0.verifiedCount,overlapTicks:p0.overlapTicks,minDistance:p0.minDistance,sampleCount:p0.sampleCount}));
    const sharedBefore=w.physics.getPosition('shared-parcel');
    expect((await api.history({operation:'undo'})).value).toMatchObject({applied:true,label:'scene:actor-actions'});
    expect(w.interactions.heldByAgent(A)).toBe('west-parcel');expect(w.interactions.heldByAgent(B)).toBe('east-parcel');
    expect((await api.history({operation:'redo'})).value.applied).toBe(true);
    await tick(api,120);
    const afterRedo=f.proof().checks;
    expect(afterRedo.slice(0,5).map(c=>c.verified),JSON.stringify(afterRedo.map(c=>({id:c.id,verified:c.verified})))).toEqual([true,true,true,true,true]);
    expect(Math.hypot(...w.physics.getPosition('shared-parcel').map((n,i)=>n-sharedBefore[i]))).toBeLessThan(.05);
    expect(afterRedo.slice(5).some(c=>c.verified)).toBe(false);
  }finally{f.close();}
},30000);
test('same target is rejected before movement; cancel one actor without stopping the other; retry after cleanup',async()=>{
  const f=await createParallelDepot(),api=f.host.scene,w=f.host.world;
  try{
    const a=api.interactActor(pick(A,'shared-parcel'));
    expect(()=>api.interactActor(pick(B,'shared-parcel'))).toThrow('SCENE_BUSY');
    const b=api.interactActor(nav(B,[4,0,-1.6]));
    for(let i=0;i<300&&(w.locomotion.status(A).status!=='moving'||w.locomotion.status(B).status!=='moving');i++)await tick(api);
    expect(w.locomotion.status(A).status).toBe('moving');expect(w.locomotion.status(B).status).toBe('moving');
    await tick(api,20);
    expect(api.cancelJob(a.id).cancellationRequested).toBe(true);
    expect(api.getLifecycleState()).toBe('executing');expect(()=>api.verify()).toThrow('SCENE_BUSY');
    const stopped=w.physics.getPosition(A),other=w.physics.getPosition(B);
    let prior=other;
    for(let i=0;i<30;i++){
      await tick(api);
      const next=w.physics.getPosition(B);
      expect(Math.hypot(...next.map((x,j)=>x-prior[j]))).toBeLessThan(.13);
      expect(next[2]).toBeLessThanOrEqual(prior[2]+.01);
      prior=next;
    }
    expect(Math.hypot(...w.physics.getPosition(A).map((x,i)=>x-stopped[i]))).toBeLessThan(.08);
    expect(Math.hypot(...w.physics.getPosition(B).map((x,i)=>x-other[i]))).toBeGreaterThan(.2);
    const j=await drain(api,[a.id,b.id]);
    expect(j.map(x=>x.status),JSON.stringify(j)).toEqual(['cancelled','succeeded']);
    expect(w.interactions.heldByAgent(A)).toBeNull();expect(w.agents.status().reservations).toEqual([]);
    const solo=await createParallelDepot();
    try{
      const only=solo.host.scene.interactActor(nav(B,[4,0,-1.6]));
      const [control]=await drain(solo.host.scene,[only.id]);
      expect(control.status).toBe('succeeded');
      const final=w.physics.getPosition(B),reference=solo.host.world.physics.getPosition(B);
      expect(Math.hypot(...final.map((x,i)=>x-reference[i]))).toBeLessThan(.08);
      console.log('cancel isolation B endpoint delta',Math.hypot(...final.map((x,i)=>x-reference[i])));
    }finally{solo.close();}
    const c=api.interactActor(nav(A,[-4,0,2]));
    expect((await drain(api,[c.id]))[0].status).toBe('succeeded');
  }finally{f.close();}
},30000);

test('unexpected member fault rolls back the entire cohort before any success receipt',async()=>{
  const f=await createParallelDepot(),api=f.host.scene,w=f.host.world;
  try{
    const original=w.locomotion.navigate.bind(w.locomotion);
    let reject;
    const injected=new Promise((_,r)=>{reject=r;});
    w.locomotion.navigate=(id,...args)=>id===A?injected:original(id,...args);
    const start=w.physics.getPosition(B),before=w.history.undoStack.length;
    const a=api.interactActor(nav(A,[-4,0,-1.6])),b=api.interactActor(nav(B,[4,0,-1.6]));
    for(let i=0;i<300&&w.locomotion.status(B).status!=='moving';i++)await tick(api);
    await tick(api,25);
    expect(Math.hypot(...w.physics.getPosition(B).map((x,i)=>x-start[i]))).toBeGreaterThan(.2);
    w.locomotion.navigate=original;
    reject(new Error('INJECTED_UNEXPECTED_FAULT'));
    const jobs=await drain(api,[a.id,b.id]);
    expect(jobs.map(j=>j.status)).toEqual(['failed','failed']);
    expect(jobs.every(j=>j.result.verification.status!=='verified')).toBe(true);
    expect(Math.hypot(...w.physics.getPosition(B).map((x,i)=>x-start[i]))).toBeLessThan(.08);
    expect(w.history.undoStack.length).toBe(before);
    expect(w.agents.status().reservations).toEqual([]);
    expect(api.getLifecycleState()).toBe('ready');
  }finally{f.close();}
},30000);

test('member success is rechecked against the common commit, not an early transient pickup',async()=>{
  const f=await createParallelDepot(),api=f.host.scene,w=f.host.world;
  try{
    const a=api.interactActor(pick(A,'west-parcel')),b=api.interactActor(nav(B,[5.9,0,-5.6]));
    for(let i=0;i<1200&&w.interactions.heldByAgent(A)!=='west-parcel';i++)await tick(api);
    expect(w.interactions.heldByAgent(A)).toBe('west-parcel');
    expect(api.getJob(a.id).status).toBe('running');
    expect(api.getJob(b.id).status).toBe('running');
    // Trusted evaluator fault injection: change the postcondition after pickup
    // but before the transaction drains. Not an available role operation.
    w.interactions.releaseHeld('west-parcel','TEST_POSTCONDITION_CHANGED');
    const [aj,bj]=await drain(api,[a.id,b.id]);
    expect(aj.status).toBe('failed');
    expect(aj.result.value.reason).toBe('COHORT_POSTCONDITION_CHANGED');
    expect(bj.status).toBe('succeeded');
    expect([...w.interactionEvidence?.values()||[]].some(e=>e.targetId==='west-parcel'&&e.capability==='PICKUP')).toBe(false);
  }finally{f.close();}
},30000);
