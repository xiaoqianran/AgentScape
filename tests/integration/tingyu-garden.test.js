import {it,expect} from 'vitest';
import {discoverExampleWorlds,packageExampleWorld} from '../../dev/exampleWorldPlugin.js';
import {openCodeProject} from '../../application/native-scene/CodeProject.js';

it('discovers Tingyu Garden, verifies its custom actions and restores the saved world',async()=>{
 const world=discoverExampleWorlds(process.cwd()).find(w=>w.slug==='tingyu-garden');
 expect(world).toBeDefined();
 const project=await packageExampleWorld(process.cwd(),world);
 const host=await openCodeProject({project,authorized:true,autoStart:false});
 let restored;
 try{
  expect(host.scene.observe().project.total).toBe(12);
  for(const [target,name,enabled] of [['lighting','set_night',true],['lanterns','set_enabled',false],['pond','set_ripples',false],['weather','set_rain',true],['walkway','set_walk',true]]){
   const job=host.scene.interact({action:'custom',target,name,args:{enabled}});
   expect(await host.scene.waitJob(job.id)).toMatchObject({status:'succeeded',result:{verification:{status:'verified'}}});
   expect(host.scene.inspect(target).state.enabled).toBe(enabled);
  }
  const seek=host.scene.interact({action:'custom',target:'walkway',name:'seek',args:{progress:.5}});
  expect(await host.scene.waitJob(seek.id)).toMatchObject({status:'succeeded',result:{verification:{status:'verified'}}});
  expect(host.scene.inspect('walkway').state.progress).toBeCloseTo(.5);
  const koi=host.scene.interact({action:'custom',target:'pond',name:'set_koi',args:{enabled:false}});
  expect(await host.scene.waitJob(koi.id)).toMatchObject({status:'succeeded',result:{verification:{status:'verified'}}});
  host.frame(1000);
  expect(host.scene.native.camera.fov).toBe(65);
  const saved=await host.scene.save();
  restored=await openCodeProject({project:saved.value,authorized:true,autoStart:false});
  for(const [target,enabled] of [['lighting',true],['lanterns',false],['pond',false],['weather',true],['walkway',true]])expect(restored.scene.inspect(target).state.enabled).toBe(enabled);
  expect(restored.scene.inspect('walkway').state.progress).toBeCloseTo(.5);
  expect(restored.scene.inspect('pond').state.koi).toBe(false);
  expect(restored.scene.native.camera.position.distanceTo(host.scene.native.camera.position)).toBeLessThan(1e-5);
 }finally{restored?.close();host.close();}
},60000);
