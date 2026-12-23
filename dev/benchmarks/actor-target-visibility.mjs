// Run from each worktree under test, with identical Node, scene and hardware.
// Optional: BENCH_ROOT points to a separate checkout to run this exact harness there.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {setImmediate} from 'node:timers/promises';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {cpus} from 'node:os';
import * as THREE from 'three';
const root=resolve(process.env.BENCH_ROOT||'.');
const fromRoot=p=>import(pathToFileURL(resolve(root,p)).href);
const {createParallelDepot,A}=await fromRoot('examples/parallel-depot/world.js');
const {StudioLiveBridgeClient}=await fromRoot('apps/studio/bridge/StudioLiveBridgeClient.js');
const countList=(process.env.BENCH_COUNTS||'8,128,1024').split(',').map(Number);
assert.ok(countList.every(n=>Number.isInteger(n)&&n>=8&&n<=4096));
const stats=s=>{const a=s.slice().sort((a,b)=>a-b);return {p50:a[Math.floor(a.length/2)],p95:a[Math.ceil(.95*a.length)-1]};};
const rows=[];
for(const physicalComponents of countList){
  const f=await createParallelDepot();
  const {host:{world,scene}}=f,bridge=new StudioLiveBridgeClient({scene,world});
  try{
    const geometry=new THREE.BoxGeometry(.25,.5,.25), material=new THREE.MeshBasicMaterial();
    const storeProps=process.argv.includes('--store-props');
    if(storeProps) await world.sceneGraph.batch(async()=>{
      for(let i=8;i<physicalComponents;i++)await world.spawn('table',{id:'shelf-'+i,active:false,position:[17+(i%48)*1.2,.25,-15+Math.floor(i/48)*1.2]});
    });
    for(let i=8;!storeProps&&i<physicalComponents;i++){
      const object=new THREE.Mesh(geometry,material);
      object.position.set(17+(i%48)*1.2,.25,-15+Math.floor(i/48)*1.2);
      scene.native.scene.add(object);
      scene.native.bindComponent({id:'shelf-'+i,object,physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.125,.25,.125]}]}});
    }
    scene.step();
    // Same target/real physics and Raycasts, no world mutation between queries.
    const check=()=>world.agents.canSee(A,'west-parcel',{view:'actor'});
    const first=check();assert.equal(first.visible,true);
    const onlyAction=process.argv.includes('--action-only');
    if(!onlyAction)for(let i=0;i<12;i++)check();
    const samples=[];
    for(let i=0;!onlyAction&&i<31;i++){
      const t=performance.now();
      for(let j=0;j<8;j++){const res=check();assert.equal(res.reason,'VISIBLE');}
      samples.push((performance.now()-t)/8);
    }
    // Full successful Studio bridge dispatch, through real navigation, pickup,
    // transaction and final verification; excludes network, display and setup.
    const frames=process.argv.includes('--frame-profile')?{}:null;
    if(frames) for(const [system,name] of [[scene,'step'],[world.physics,'updateCollisionEvents'],[world.locomotion,'rebuildAgentIndex']]){
      const original=system[name].bind(system),times=frames[name]=[];
      system[name]=(...args)=>{const t=performance.now();try{return original(...args);}finally{times.push(performance.now()-t);}};
    }
    const start=performance.now(),started=await bridge.execute({method:'actorRoleInteract',args:{interaction:{
      actor:A,target:'west-parcel',action:'invoke',name:'pickup',source:'native-physics',args:{}
    }}});
    const admittedMs=performance.now()-start;
    let steps=0;
    for(;steps<1800&&scene.getJob(started.id).status==='running';steps++){
      scene.step();if(steps%12===0)await setImmediate();else await Promise.resolve();
    }
    const fullMs=performance.now()-start,job=scene.getJob(started.id);
    assert.equal(job.status,'succeeded',JSON.stringify({status:job.status,diagnostics:job.result?.diagnostics,steps}));assert.equal(job.result.verification.status,'verified');
    assert.equal(world.interactions.heldByAgent(A),'west-parcel');
    rows.push({...(storeProps?{managedDormantProps:physicalComponents-8}:{physicalComponents}),viewQueryMs:samples.length?stats(samples):null,admittedMs,fullMs,steps,visible:first.visibility,
      target:first.id,position:first.position,verification:job.result.verification.status,...(frames?{storeObjects:world.store.size,colliders:world.physics.colliderRuntime.size,
        actorPosition:world.physics.getPosition(A),held:world.interactions.heldByAgent(A),
        frames:Object.fromEntries(Object.entries(frames).map(([name,ms])=>[name,{calls:ms.length,...stats(ms),total:ms.reduce((a,b)=>a+b,0)}]))}:{})});
  }finally{bridge.dispose();f.close();}
}
console.log('MEASURE '+JSON.stringify({sha:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),cpu:cpus()[0].model,node:process.version,rows}));
