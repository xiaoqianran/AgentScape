import {createInterface} from 'node:readline';
import {setImmediate} from 'node:timers/promises';
import {createCanalStation} from '../../examples/canal-station/station.js';

// Interactive tool facade for a private, disposable physical benchmark.
// No pre-scripted route, privileged motion, automatic retry or goal completion.
const fixture=await createCanalStation({blocked:process.argv.slice(2)});
const api=fixture.host.scene;
const lines=createInterface({input:process.stdin,terminal:false});
const print=value=>process.stdout.write(JSON.stringify(value)+'\n');
let sequence=0;
print({ready:true,goal:'Reach the east water sampling station and obtain a verified sample action.',tools:['scene_observe','scene_navigation','scene_interact','scene_job','close']});
try{
  for await(const line of lines){
    let input;
    try{
      input=JSON.parse(line);
      let value;
      if(input.tool==='close'){print({seq:++sequence,closed:true});break;}
      if(input.tool==='scene_observe')value=api.observe(input.args??{});
      else if(input.tool==='scene_navigation')value=await api.diagnoseNavigation(input.args);
      else if(input.tool==='scene_interact')value=api.interact(input.args);
      else if(input.tool==='scene_job'){
        const id=input.args.id;
        let job=api.getJob(id);
        for(let i=0;i<1800&&job.status==='running';i++){
          api.step();if(i%12===0)await setImmediate();else await Promise.resolve();
          job=api.getJob(id);
        }
        value=job.status==='running'?job:await api.waitJob(id);
      }else throw Error('UNKNOWN_TOOL');
      print({seq:++sequence,tool:input.tool,value});
    }catch(error){print({seq:++sequence,tool:input?.tool,error:error.code||error.message});}
  }
}finally{lines.close();fixture.close();}
