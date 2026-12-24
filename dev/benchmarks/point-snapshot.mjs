// CPU-only; reproduce with node --expose-gc dev/benchmarks/point-snapshot.mjs.
// Baseline is NativeObjectScene's live getWorldPosition linear scan kernel,
// not a simulation/render/GLB benchmark. Both paths return object identity.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { cpus } from 'node:os';
import { Group, Scene, Vector3 } from 'three';
import { createPointSnapshot } from '../../sdk/extras/spatial.js';

const elapsed = (fn) => { const t=performance.now(), value=fn(); return [performance.now()-t,value]; };
const median = values => values.toSorted((a,b)=>a-b)[Math.floor(values.length/2)];
const round = value => Number(value.toFixed(3));
const rows=[];
for(const n of [100,1000,10000]){
  const scene=new Scene(), objects=Array.from({length:n},(_,i)=>{
    const g=new Group();g.position.set(i%100,0,Math.floor(i/100));scene.add(g);return g;
  });
  const requests=Array.from({length:100},(_,i)=>[i*17%100,0,i*31%Math.max(1,Math.ceil(n/100))]);
  const temp=new Vector3();
  function live(point,radius=Infinity,nearest=false){
    const center=new Vector3(...point), result=[];let best=radius*radius, match=null;
    for(const object of objects){
      const d=center.distanceToSquared(object.getWorldPosition(temp));
      if(!Number.isFinite(d)||d>best)continue;
      if(nearest){best=d;match=object;}else result.push(object);
    }
    return nearest?match:result;
  }
  global.gc?.(); const heapBefore=process.memoryUsage().heapUsed;
  const [capture,s]=elapsed(()=>createPointSnapshot(objects));
  global.gc?.(); const heapDelta=process.memoryUsage().heapUsed-heapBefore;
  const runs=[];
  for(let repeat=0;repeat<7;repeat++){
    // Apply native edits before capture. No query-time live transform scan on snapshot side.
    objects[repeat%n].position.y=repeat*.25;
    const [refresh]=elapsed(()=>s.refresh());
    let a,b,c,d, liveNearest, snapshotNearest,liveWithin,snapshotWithin;
    if(repeat%2){
      [b,snapshotNearest]=elapsed(()=>requests.map(p=>s.nearest(p)));
      [d,snapshotWithin]=elapsed(()=>requests.map(p=>s.within(p,5)));
      [a,liveNearest]=elapsed(()=>requests.map(p=>live(p,Infinity,true)));
      [c,liveWithin]=elapsed(()=>requests.map(p=>live(p,5)));
    }else{
      [a,liveNearest]=elapsed(()=>requests.map(p=>live(p,Infinity,true)));
      [c,liveWithin]=elapsed(()=>requests.map(p=>live(p,5)));
      [b,snapshotNearest]=elapsed(()=>requests.map(p=>s.nearest(p)));
      [d,snapshotWithin]=elapsed(()=>requests.map(p=>s.within(p,5)));
    }
    for(let i=0;i<requests.length;i++) {
      assert.equal(snapshotNearest[i],liveNearest[i]);
      assert.equal(snapshotWithin[i].length,liveWithin[i].length);
      assert.ok(snapshotWithin[i].every((o,j)=>o===liveWithin[i][j]));
    }
    if(repeat>=2)runs.push({refresh,liveNearest:a,snapshotNearest:b,liveWithin:c,snapshotWithin:d,liveTotal:a+c,snapshotTotal:refresh+b+d});
  }
  const metric=key=>round(median(runs.map(row=>row[key])));
  rows.push({objects:n,queriesPerKind:100,captureMs:round(capture),retainedHeapDeltaKiB:Math.round(heapDelta/1024),
    refreshMs:metric('refresh'),liveNearest100Ms:metric('liveNearest'),snapshotNearest100Ms:metric('snapshotNearest'),
    liveWithin100Ms:metric('liveWithin'),snapshotWithin100Ms:metric('snapshotWithin'),liveTotalMs:metric('liveTotal'),
    snapshotTotalWithRefreshMs:metric('snapshotTotal'),matched:700*2});
  s.dispose();scene.clear();
}
console.log(JSON.stringify({cpu:cpus()[0].model,node:process.version,gcExposed:typeof global.gc==='function',rows},null,2));
