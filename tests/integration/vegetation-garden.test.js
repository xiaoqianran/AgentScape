import {it,expect} from 'vitest';
import * as THREE from 'three';
import {createVegetation,vegetationInputs} from '../../examples/vegetation-garden/vegetation.js';
import {buildCodeProject} from '../../dev/build-code-project.mjs';
import {openCodeProject} from '../../application/native-scene/CodeProject.js';

const patches=[{id:'reeds',style:'reed',center:[2,3],width:3,depth:2,count:80,maturity:.6}];
const dry={humidity:.05,wind:[0,0,0]},wet={humidity:.95,wind:[0,0,0]},wind={...wet,wind:[11,0,5]};
const update=(layer,weather,camera,tick=12)=>layer.update({weather,camera,tick,dt:1/60,force:true});
const colorOf=mesh=>Array.from(mesh.instanceColor.array.slice(0,12));
const positions=mesh=>mesh.instanceMatrix.array.filter((_,i)=>[12,13,14].includes(i%16));

it('keeps seeded roots stable while wetness, age, wind and LOD change only the visual instances',()=>{
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  camera.position.set(2,3,0);
  const a=createVegetation(THREE,scene,{seed:4,patches});
  const b=createVegetation(THREE,scene,{seed:4,patches});
  const c=createVegetation(THREE,scene,{seed:5,patches});
  try{
    update(a,dry,camera);update(b,dry,camera);update(c,dry,camera);
    const mesh=a.root.children[0],roots=positions(mesh),color=colorOf(mesh),calm=mesh.instanceMatrix.array.slice(),near=a.read()[0];
    expect(positions(b.root.children[0])).toEqual(roots);
    expect(positions(c.root.children[0])).not.toEqual(roots);
    expect(near).toMatchObject({wet:.05,detail:'near',visibleInstances:80,strength:0});
    update(a,wet,camera);
    expect(colorOf(mesh)).not.toEqual(color);
    expect(mesh.instanceMatrix.array).toEqual(calm);
    update(a,wind,camera,12);
    expect(mesh.instanceMatrix.array).not.toEqual(calm);
    expect(positions(mesh)).toEqual(roots);
    expect(a.read()[0].maturity).toBe(near.maturity);
    update(a,wind,camera,45);
    expect(a.read()[0].maturity).toBeGreaterThan(near.maturity);
    camera.position.z=32;update(a,wind,camera,48);
    expect(a.read()[0]).toMatchObject({visibleInstances:36,detail:'far'});
    expect(a.read()[0].triangles).toBeLessThan(near.triangles*.25);
    camera.position.z=0;update(a,wind,camera,52);
    expect(a.read()[0].visibleInstances).toBe(80);
    expect(positions(mesh)).toEqual(roots);
    expect(scene.children).toHaveLength(3);
    let gpuRelease=0;
    for(const resource of [mesh,mesh.geometry,mesh.material])resource.addEventListener('dispose',()=>gpuRelease++);
    a.dispose();a.dispose();
    expect(gpuRelease).toBe(3);
    expect(scene.children).not.toContain(a.root);
    expect(a.root.children).toHaveLength(0);
  }finally{a.dispose();b.dispose();c.dispose();}
});

it('prefers explicitly valid Planter samples, not a made-up water balance',()=>{
  const bed={sampleAvailable:true,waterL:2,capacityL:4,growth:.21,health:.72};
  expect(vegetationInputs(wet,bed,60,1/60,.6)).toMatchObject({wet:.5,maturity:.21,health:.72});
  expect(vegetationInputs(wet,{...bed,sampleAvailable:false},60,1/60,.6)).toMatchObject({wet:.95,health:1});
  const scene=new THREE.Scene(),v=createVegetation(THREE,scene,{seed:4,patches,readPlanter:id=>id==='reeds'?bed:null});
  try{update(v,wet,null);expect(v.read()[0]).toMatchObject({wet:.5,maturity:.21});}finally{v.dispose();}
});

it('packages as a lazy MIT-preserving chunk and restores headless state without drawing foliage',async()=>{
  const project=await buildCodeProject({entry:'examples/vegetation-garden/world.js',id:'world_d1e455d558084b03838605a6faa1a7ec'});
  const chunks=Object.values(project.files);
  expect(project.source).not.toContain('Leaf ribbon topology');
  expect(chunks.some(text=>text.includes('Copyright (c) 2026 maxliebscher'))).toBe(true);
  expect(project.source.length+chunks.reduce((sum,content)=>sum+content.length,0)).toBeLessThan(20000);
  const host=await openCodeProject({project:{...project,state:{enabled:false,seed:731}},authorized:true,autoStart:false});
  let restored;
  try{
    await host.scene.keyframes({operation:'replace',tracks:[{id:'weather',kind:'environment',keyframes:[
      {tick:0,value:{weather:'rain',daylight:.8,...wet}}]}]});
    host.scene.step();
    expect(host.scene.inspect('vegetation_display').state).toMatchObject({enabled:false,backend:'headless',seed:731,groups:[]});
    const saved=(await host.scene.save()).value;
    restored=await openCodeProject({project:saved,authorized:true,autoStart:false});
    expect(restored.world.timeline.environmentState()).toMatchObject(wet);
    expect(restored.scene.inspect('vegetation_display').state).toMatchObject({enabled:false,seed:731,groups:[]});
  }finally{restored?.close();host.close();}
});
