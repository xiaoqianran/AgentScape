import {it,expect} from 'vitest';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {WorldStorage} from '../../application/scene/WorldStorage.js';
import {MemoryWorldBlocks} from '../../application/scene/MemoryWorldBlocks.js';
import {CUMULUS_ID} from '../../modules/world/content/CloudPresets.js';

const sky={cloudPreset:CUMULUS_ID};
const project=(id,withSky=false)=>({schema:'agentscape.scene-project',schemaVersion:1,name:'Weather study',environment:{type:'builtin',id},objects:[],...(withSky?{presentation:sky}:{})});
const apply=(scene,presentation)=>scene.apply({operations:[{type:'setPresentation',presentation}]});

it.each(['woodland-workshop','grand-urban-block'])('opens and restores the same authored sky without changing %s geometry',async id=>{
  const scene=await openScene({project:project(id,true)});let reopened;
  try{
    const world=managedHostWorld(scene),env=world.environment,colliders=env.colliders,baseClouds=env.rendering.volumetricClouds;
    expect(scene.observe()).toMatchObject({cloudDisplay:'not-rendered',presentation:sky});
    expect(world.presentation.cloudWeather.clouds).toMatchObject({form:'cumulus',seed:18});
    await scene.keyframes({operation:'replace',tracks:[{kind:'environment',id:'sky-weather',keyframes:[
      {tick:0,value:{weather:'clear',daylight:1,cloudSeed:19}},
      {tick:120,value:{weather:'storm',daylight:.5,cloudSeed:42,wind:[1,0,0]}}
    ]}]});
    await scene.keyframes({operation:'seek',tick:120});
    // A transport seek chooses weather; it doesn't rewind or advance the physics clock.
    expect(world.presentation.cloudWeather.clouds).toMatchObject({seed:42,coverage:.94});
    for(let i=0;i<120;i++)scene.step();
    expect(world.presentation.cloudWeather.clouds.offset[0]).toBeCloseTo(-.5,5);
    expect(env.id).toBe(id);expect(env.colliders).toBe(colliders);expect(env.rendering.volumetricClouds).toBe(baseClouds);
    const bundle=(await scene.save()).value;
    expect(bundle.project).toMatchObject({environment:{id},presentation:sky});
    reopened=await openScenePackage(JSON.stringify(bundle));
    expect(reopened.observe()).toMatchObject({presentation:sky,cloudDisplay:'not-rendered'});
    expect(managedHostWorld(reopened).presentation.cloudWeather.clouds.seed).toBe(42);
  }finally{reopened?.close();scene.close();}
},30000);

it('shares edit, clear, undo and redo with existing scene presentation; legacy packages stay unadorned',async()=>{
  const scene=await openScene({project:project('cloudland-workshop')});
  try{
    const world=managedHostWorld(scene),native=world.environment.rendering.volumetricClouds;
    expect(scene.observe().presentation).toBeNull();
    expect((await scene.save()).value.project).not.toHaveProperty('presentation');
    expect((await apply(scene,sky)).status).toBe('succeeded');
    await scene.history({operation:'undo'});expect(scene.observe()).not.toHaveProperty('cloudDisplay');
    expect(world.environment.rendering.volumetricClouds).toBe(native);
    await scene.history({operation:'redo'});expect(world.presentation.cloudWeather.clouds).not.toBe(native);
    await apply(scene,{});expect(world.presentation.cloudWeather).toBeNull();expect(world.environment.rendering.volumetricClouds).toBe(native);
    await expect(apply(scene,{cloudPreset:'unknown'})).rejects.toThrow();
  }finally{scene.close();}
},30000);

it('retains the selection in world archives without leaking it across world changes',async()=>{
  const storage=new WorldStorage(new MemoryWorldBlocks());
  const source=await openScene({project:project('grand-urban-block',true)});
  const target=await openScene({project:project('monument-hall')});
  try{
    const oldRoot=(await target.exportWorld(storage)).value,root=(await source.exportWorld(storage)).value;
    await (await target.prepareWorld(storage,root)).commit();
    expect(target.snapshot()).toMatchObject({metadata:{environment:'grand-urban-block'},presentation:sky});
    await (await target.prepareWorld(storage,oldRoot)).commit();
    expect(target.snapshot().metadata.environment).toBe('monument-hall');
    expect(target.observe().presentation).toBeNull();expect(target.observe()).not.toHaveProperty('cloudDisplay');
  }finally{target.close();source.close();}
},30000);
