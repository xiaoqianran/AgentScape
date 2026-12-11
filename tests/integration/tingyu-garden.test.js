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
  expect(host.scene.observe().project.total).toBe(10);
  for(const [target,name,enabled] of [['lighting','set_night',true],['lanterns','set_enabled',false],['pond','set_ripples',false]]){
   const job=host.scene.interact({action:'custom',target,name,args:{enabled}});
   expect(await host.scene.waitJob(job.id)).toMatchObject({status:'succeeded',result:{verification:{status:'verified'}}});
   expect(host.scene.inspect(target).state.enabled).toBe(enabled);
  }
  host.frame(1000);
  const saved=await host.scene.save();
  restored=await openCodeProject({project:saved.value,authorized:true,autoStart:false});
  for(const [target,enabled] of [['lighting',true],['lanterns',false],['pond',false]])expect(restored.scene.inspect(target).state.enabled).toBe(enabled);
 }finally{restored?.close();host.close();}
},60000);
