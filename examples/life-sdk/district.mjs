import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {setImmediate} from 'node:timers/promises';
import {AgentScape} from 'agentscape3d-engine';

const [command, file='life-district.bundle.json']=process.argv.slice(2);
if(!['create','reopen'].includes(command)){
  throw Error('Usage: node district.mjs <create|reopen> [bundle-file]');
}

const resident='guest_resident';
const arrival=[0,0,.7];
const physical=(id,asset,position)=>({
  id,asset:'builtin://'+asset,level:'physical',transform:{position}
});

const scene=await AgentScape.open(command==='create'?{
  project:{
    schema:'agentscape.scene-project',schemaVersion:1,name:'Guest district',
    environment:{type:'builtin',id:'life-district'},
    objects:[physical(resident,'agent',[-7,0,.7]),physical('guest_desk','table',[0,0,-1.6])]
  }
}:{bundle:JSON.parse(await readFile(file,'utf8'))});

try{
  if(command==='create'){
    const {id}=scene.interact({action:'navigate',actor:resident,position:arrival});
    let outcome;
    void scene.waitJob(id).then(job=>{outcome={job};},error=>{outcome={error};});
    // Drive only this author's headless world, bounded independently of machine speed.
    for(let step=0;step<3600&&!outcome;step++){
      scene.step();
      if(step%12===0)await setImmediate();
      else await Promise.resolve();
    }
    assert.ok(outcome,'Navigation did not settle within 3600 steps');
    if(outcome.error)throw outcome.error;
    const {job}=outcome;
    assert.equal(job.result?.verification?.status,'verified',JSON.stringify(job.result));
  }
  const {position}=scene.inspectPhysics({id:resident});
  assert.ok(Math.hypot(position[0]-arrival[0],position[2]-arrival[2])<.3,
    'The resident must be physically at the destination');
  assert.ok(scene.observe().objects.some(item=>item.id==='guest_desk'&&item.physicsRegistered));
  if(command==='create'){
    const {value}=await scene.save();
    await writeFile(file,JSON.stringify(value),{flag:'wx'});
  }
  console.log(JSON.stringify({command,resident,position,deskPhysics:true}));
}finally{
  scene.close();
}
