// Real local GLB assets, full public Engine SDK and fixed steps. CPU-only;
// run one profile per process to bound memory and avoid cross-run retained state.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { cpus, freemem, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import { Scene, PerspectiveCamera, REVISION } from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { attach } from '../../sdk/engine/src/index.ts';
import { createHeadlessGLTFLoader } from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import { createAssetModule } from '../../modules/asset/AssetModule.js';
import { assetManifests } from '../../modules/asset/registry/manifests/index.js';
import { createPointSnapshot } from '../../sdk/extras/spatial.js';
import { bvhRuntimeStatus } from '../../modules/rendering/spatial/ThreeBvhRuntime.js';
import { disposeObject3D } from '../../modules/rendering/disposeObject3D.js';

const profile = process.argv[2] || 'mixed-physical', count = Number(process.argv[3] || 100), batchSize=Number(process.argv[4]||32);
assert(['native-visual','managed-visual','mixed-visual','mixed-physical'].includes(profile));
const maxCount=profile==='native-visual'?3000:100;
assert(Number.isSafeInteger(count) && count >= 10 && count <= maxCount, 'Count must be 10..'+maxCount+' for '+profile);
assert(Number.isSafeInteger(batchSize)&&batchSize>=1&&batchSize<=32, 'Batch size must be 1..32');
const MiB = 1024**2, hash = bytes => createHash('sha256').update(bytes).digest('hex');
const timed = fn => { const t=performance.now(), value=fn(); return [performance.now()-t,value]; };
const timedAsync = async fn=>{const t=performance.now(),value=await fn();return [performance.now()-t,value];};
const memory = () => { const m=process.memoryUsage();return {rss:m.rss/MiB,heap:m.heapUsed/MiB,external:m.external/MiB,freeRam:freemem()/MiB}; };
const stats = values => {
  const sorted=values.toSorted((a,b)=>a-b);
  return {p50:sorted[Math.ceil(sorted.length*.5)-1],p95:sorted[Math.ceil(sorted.length*.95)-1],max:sorted.at(-1)};
};
const started=performance.now();
function guard() {
  if(memory().rss>1536||freemem()/MiB<2048||performance.now()-started>180_000)
    throw new Error('BENCH_BUDGET_EXCEEDED '+JSON.stringify(memory()));
}
const row={profile,count,batchSize,node:process.version,three:REVISION,cpu:cpus()[0].model,ramMiB:totalmem()/MiB,
  before:memory(),assets:[],native:0,managed:0,nativeDynamic:0,managedArticulated:0,
  meshes:0,objectNodes:0,triangles:0,skinnedMeshes:0,queryRequestsPerKind:100,
  bvhBefore:bvhRuntimeStatus().acceleratedObjectCount};
const host=new Scene(), loader=createHeadlessGLTFLoader();
const assets=createAssetModule({ manifests:structuredClone(assetManifests),gltfLoader:loader,
  volatile:true,manifestStore:null,libraryStore:null });
const fixtures=[];
let world, snapshot;
const nativeObjects=[], nativeDynamic=[];
const positions=i=>[(i%60)*5,0,Math.floor(i/60)*5];
try {
  // Use exactly the same admitted GLB bytes for native visual and managed visual;
  // the managed physical cabinet uses its original bundled articulated manifest.
  for(const file of ['cabinet.glb','agent-robot.glb']){
    const bytes=new Uint8Array(await readFile(new URL('../../public/assets/'+file,import.meta.url)));
    const [admitMs,admitted]=await timedAsync(()=>assets.importGLB({bytes,level:'visual'}));
    const admittedBytes=await assets.readAssetBytes(admitted.manifest.id);
    const [parseMs,root]=await timedAsync(()=>loader.loadBytes(admittedBytes));
    fixtures.push({root,asset:admitted.asset});
    row.assets.push({file,sourceBytes:bytes.byteLength,sourceSha256:hash(bytes),
      admittedBytes:admittedBytes.byteLength,admittedSha256:hash(admittedBytes),admitMs,parseMs});
  }
  const [attachMs,attached]=await timedAsync(()=>attach(host,{ camera:new PerspectiveCamera(), assetModule:assets,
    autoStart:false,renderer:{render(){throw new Error('HOST_RENDER_CALLED');},extensions:{has:()=>false}},
    colliders:[{shape:'box',halfExtents:[160,.1,140],position:[150,-.1,120]}] }));
  world=attached;row.attachMs=attachMs;
  const t=performance.now(), buildTimes=[], pending=[];
  async function flush() {
    if(!pending.length)return;
    const at=performance.now(), items=pending.splice(0);
    const result=await world.apply({operations:items.map(({model})=>({type:'add',model}))});
    assert.equal(result.status,'succeeded');
    assert.equal(result.value.applied.length,items.length);
    const ms=(performance.now()-at)/items.length;
    for(const {model,cabinetBody} of items){
      const object=world.get(model.id);assert(object?.isObject3D);row.managed++;
      if(cabinetBody)row.managedArticulated++;
      buildTimes.push(ms);
    }
    guard();
  }
  for(let i=0;i<count;i++){
    const at=performance.now(), isNative=profile==='native-visual'||(profile.startsWith('mixed')&&i%2===0);
    const nativeBody=profile==='mixed-physical'&&i%10===0;
    const cabinetBody=profile==='mixed-physical'&&i%10===1;
    const fixture=fixtures[!nativeBody&&!cabinetBody&&i%4===3?1:0];
    const pos=positions(i),id='item-'+i;
    if(isNative){
      const object=cloneSkeleton(fixture.root);
      if(nativeBody)pos[1]=1;
      object.position.fromArray(pos);host.add(object);
      world.register(object,{id,tags:['visual'],...(nativeBody?{physics:{body:'dynamic',
        colliders:[{shape:'box',halfExtents:[.85,1,.36],translation:[0,1,0]}]}}:{})});
      nativeObjects.push(object);row.native++;
      if(nativeBody){nativeDynamic.push(object);row.nativeDynamic++;}
      buildTimes.push(performance.now()-at);
    }else{
      pending.push({model:{id,asset:cabinetBody?'builtin://cabinet':fixture.asset,
        position:pos,level:cabinetBody?'physical':'visual'},cabinetBody});
      if(pending.length===batchSize)await flush();
    }
    if((i+1)%50===0){guard();row.sampledPeakRss=Math.max(row.sampledPeakRss||0,memory().rss);
      console.log('BUILD '+(i+1)+' '+Math.round(performance.now()-t)+'ms');}
  }
  await flush();
  row.buildMs=performance.now()-t;row.buildPerObjectAmortized=stats(buildTimes);
  console.log('BUILT '+row.buildMs.toFixed(1)+'ms');
  const all=world.find({scope:'all'});
  assert.equal(all.length,count);
  assert.equal(world.find({scope:'native'}).length,row.native);
  assert.equal(world.find({scope:'managed'}).length,row.managed);
  for(const object of all)object.traverse(node=>{
    row.objectNodes++;
    if(!node.isMesh)return;
    row.meshes++;row.skinnedMeshes+=Number(Boolean(node.isSkinnedMesh));
    row.triangles+=(node.geometry?.index?.count||node.geometry?.attributes?.position?.count||0)/3;
  });
  row.sharedAssets=assets.loader.stats();
  row.accelerated=bvhRuntimeStatus().acceleratedObjectCount-row.bvhBefore;
  global.gc?.();row.loaded=memory();guard();
  for(let i=0;i<3;i++)world.step();
  const heightBefore=nativeDynamic[0]?.position.y;
  const stepTimes=[];
  for(let i=0;i<12;i++)stepTimes.push(timed(()=>world.step())[0]);
  row.step=stats(stepTimes);console.log('STEPS '+JSON.stringify(row.step));row.nativeDynamicY=[heightBefore??null,nativeDynamic[0]?.position.y??null];
  if(nativeDynamic.length){
    assert(Number.isFinite(nativeDynamic[0].position.y));
    assert.notEqual(heightBefore,nativeDynamic[0].position.y,'a real dynamic body must advance');
  }
  const requests=Array.from({length:100},(_,i)=>positions(i*8191%count));
  const scope={scope:'all'}, [capture,pointIndex]=timed(()=>createPointSnapshot(world.find(scope)));
  snapshot=pointIndex;row.snapshotCaptureMs=capture;
  const samples=[];
  function live(){return [requests.map(p=>world.nearest(p,scope)),requests.map(p=>world.within(p,5.1,scope))];}
  function indexed(){return [requests.map(p=>snapshot.nearest(p)),requests.map(p=>snapshot.within(p,5.1))];}
  for(let trial=0;trial<5;trial++){
    guard();
    // Change actual host transform and advance actual physics before sampling.
    const visual=nativeObjects.find(o=>!nativeDynamic.includes(o));
    if(visual)visual.position.y=trial*.1;
    if(row.nativeDynamic||row.managedArticulated)world.step();
    // Capture the complete current membership once per sampled point-in-time.
    const refresh=timed(()=>snapshot.refresh(world.find(scope)))[0];
    let a,b,x,y;
    if(trial%2){[b,y]=timed(indexed);[a,x]=timed(live);}
    else{[a,x]=timed(live);[b,y]=timed(indexed);}
    for(let i=0;i<requests.length;i++){
      assert.equal(y[0][i],x[0][i]);
      assert.equal(y[1][i].length,x[1][i].length);
      assert(y[1][i].every((o,j)=>o===x[1][i][j]));
    }
    if(trial>=2)samples.push({liveMs:a,indexedMs:b,refreshMs:refresh,indexTotalMs:b+refresh});
  }
  row.querySamples=samples;row.equalResults=100*2*5;
  row.queryMedian=Object.fromEntries(Object.keys(samples[0]).map(k=>[k,stats(samples.map(x=>x[k])).p50]));
  row.sampledEnd=memory();
  row.closeMs=timed(()=>world.close())[0];world=null;
  row.bvhAfter=bvhRuntimeStatus().acceleratedObjectCount;
  row.releasedAssets=assets.loader.stats();
  assert.equal(row.bvhAfter,row.bvhBefore);
  assert.equal(row.releasedAssets.references,0);
  assert(nativeObjects.every(o=>o.parent===host),'host must retain borrowed objects');
  console.log('ROW '+JSON.stringify(row));
} finally {
  snapshot?.dispose();world?.close();
  for(const object of nativeObjects)object.removeFromParent();
  for(const {root} of fixtures)disposeObject3D(root);
  host.clear();
}
