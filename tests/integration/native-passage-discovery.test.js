import * as THREE from 'three';
import {expect,test} from 'vitest';
import {setImmediate} from 'node:timers/promises';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
import {A,B,END,createServicePassage} from '../../examples/service-passage/world.js';

async function openLayout({width=1.1,blocked=false,oneEnd=false,headroom=false,proxy=false,slant=false,authored=[],explicit=false,auto=true}={}){
  const scene=new THREE.Scene(),fixed=new THREE.Group();
  scene.add(fixed);
  const colliders=[];
  const box=(size,position)=>{
    if(explicit==='typed-trimesh'){
      const geometry=new THREE.BoxGeometry(...size);
      colliders.push({shape:'trimesh',vertices:geometry.attributes.position.array.slice(),indices:geometry.index.array.slice(),translation:position});
      geometry.dispose();return null;
    }
    if(explicit){
      colliders.push({shape:'box',halfExtents:size.map(n=>n/2),translation:position});return null;
    }
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size));
    mesh.position.fromArray(position);fixed.add(mesh);return mesh;
  };
  // Held-out map: shifted four metres in X, floor at Y=3, horizontal
  // lane along X rather than Z, different size and no demo bay markers.
  box([12,.2,9],[4,2.9,1]);
  box([12,.2,9],[4,-.1,1]); // independent lower floor, not a gate
  for(const sign of [-1,1]){
    const wall=box([4,2.1,3.3],[4,4.05,1+sign*(width+3.3)/2]);
    if(slant)wall.rotation.y=.2;
  }
  if(blocked)box([.25,1,1.2],[4,3.5,1]);
  if(oneEnd)box([2.5,1.9,9],[.6,3.95,1]);
  if(headroom)box([3,.2,1.5],[4,4.4,1]);
  const host=await attachNativeScene({scene,camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}},
    autoStart:false,staticMeshes:explicit?[]:[fixed],colliders,trafficPassages:authored,autoTrafficPassages:auto,...(proxy?{navigationRoot:fixed}:{})});
  return {host,close(){host.close();scene.traverse(o=>{o.geometry?.dispose();o.material?.dispose?.();});}};
}

test('discovers off-lane bays and two role jobs complete without overlapping the real lane',async()=>{
  const f=await createServicePassage({traffic:'auto'}),api=f.host.scene;
  try{
    const gates=api.native.trafficPassages();
    expect(gates).toHaveLength(1);
    expect(gates[0]).toMatchObject({id:'auto-passage-1'});
    expect(gates[0].waitingAreas).toHaveLength(4);
    gates[0].waitingAreas.length=0;
    expect(api.native.trafficPassages()[0].waitingAreas).toHaveLength(4);
    const jobs=[A,B].map(id=>api.interactActor({action:'navigate_route',actor:id,positions:[[0,0,0],END[id]]}));
    let waitTicks=0;
    for(let i=0;i<3000&&jobs.some(j=>api.getJob(j.id).status==='running');i++){
      api.step();if(f.telemetry().movement.some(m=>m.phase==='waiting-passage'))waitTicks++;
      if(i%12===0)await setImmediate();else await Promise.resolve();
    }
    const proof=f.proof();
    console.log('AUTO PASSAGE',JSON.stringify({definitions:api.native.trafficPassages(),waitTicks,sharedTicks:proof.sharedTicks,
      minDistance:proof.minDistance,verifiedCount:proof.verifiedCount,entries:proof.entries,exits:proof.exits}));
    expect(jobs.map(j=>api.getJob(j.id).status)).toEqual(['succeeded','succeeded']);
    expect(waitTicks).toBeGreaterThan(10);
    expect(proof).toMatchObject({status:'world-accepted',verifiedCount:4,sharedTicks:0});
  }finally{f.close();}
},30000);

test('discovers the shifted orthogonal lane above a separate floor, without gating routes on that floor',async()=>{
  const f=await openLayout();
  try{
    const [gate,...extra]=f.host.scene.native.trafficPassages();
    expect(extra).toHaveLength(0);
    expect(gate?.min).toEqual([2,expect.closeTo(2.77,2),expect.closeTo(.45,2)]);
    expect(gate?.max).toEqual([6,expect.closeTo(3.23,2),expect.closeTo(1.55,2)]);
    expect(gate?.waitingAreas).toHaveLength(4);
    const t=f.host.world.locomotion.traffic;
    const lower={id:'lower'};
    const route=await f.host.world.navigation.findPath([1,0,1],[7,0,1]);
    expect(route.reachable).toBe(true);
    t.prepare(lower,route.path);
    expect(t.requests.has(lower)).toBe(false);
    const sameFloor={id:'same-floor'};
    t.prepare(sameFloor,[[1,3,1],[7,3,1]]);
    expect(t.requests.has(sameFloor)).toBe(true);
  }finally{f.close();}
},30000);

test.each([
  ['wide two-lane', {width:1.9}],['too narrow to walk',{width:.68}],['physically choked',{blocked:true}],
  ['no safe bay at one end',{oneEnd:true}],['insufficient headroom',{headroom:true}],
  ['caller-provided nav proxy',{proxy:true}],['unsupported rotated walls',{slant:true}]
])('does not silently gate a %s layout',async(_name,options)=>{
  const f=await openLayout(options);
  try{expect(f.host.scene.native.trafficPassages()).toEqual([]);}finally{f.close();}
},30000);

test('an explicitly authored gate takes precedence without scanning or building navigation',async()=>{
  const gate={id:'manual-lane',min:[2,2.8,.45],max:[6,3.2,1.55],
    waitingAreas:[{min:[-.3,2.8,-2],max:[.3,3.2,-1.4]}]};
  const f=await openLayout({authored:[gate]});
  try{
    expect(f.host.scene.native.trafficPassages()).toEqual([gate]);
    expect(f.host.world.navigation.lastBuild).toBeNull();
    expect([...f.host.world.locomotion.traffic.gates.keys()]).toEqual(['manual-lane']);
  }finally{f.close();}
},30000);

test.each([true,'typed-trimesh'])('detects explicit physical geometry (%s) without using render meshes',async explicit=>{
  const f=await openLayout({explicit});
  try{
    expect(f.host.scene.native.trafficPassages()).toMatchObject([{id:'auto-passage-1'}]);
  }finally{f.close();}
},30000);

test('ordinary native attachment does not automatically scan the same qualifying geometry',async()=>{
  const f=await openLayout({auto:false});
  try{
    expect(f.host.scene.native.trafficPassages()).toEqual([]);
    expect(f.host.world.navigation.lastBuild).toBeNull();
  }finally{f.close();}
},30000);
