import {describe,it,expect} from 'vitest';
import {openCodeProject} from '../../application/native-scene/CodeProject.js';

const project={
  id:'freight-hook-contract',name:'Freight hook contract',schema:'agentscape.code-project',schemaVersion:1,
  resources:{},source:`export function createProject({THREE}){
    const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
    let count=0,ticks=[];
    return {scene,camera,renderer:{render(){},extensions:{has:()=>false}},
      onFixedStep(dt,tick){count++;ticks.push([dt,tick]);},
      serialize(){return {count,ticks}},restore(state){count=state.count;ticks=state.ticks;}
    };
  }`
};
const open=value=>openCodeProject({project:value,authorized:true,autoStart:false});
describe('Code Project fixed simulation hook',()=>{
  it('runs before native physics at each fixed step and persists explicit state only',async()=>{
    const host=await open(project);let fresh;
    try{
      host.frame(0,false);host.frame(1000/30,false);
      expect(host.world.simulation.tick).toBe(2);
      host.scene.step();
      const exported=(await host.save()).value;
      expect(exported.state).toEqual({count:3,ticks:[[1/60,1],[1/60,2],[1/60,3]]});
      fresh=await open(exported);
      expect((await fresh.save()).value.state).toEqual(exported.state);
      fresh.scene.step();
      expect((await fresh.save()).value.state.count).toBe(4);
    }finally{fresh?.close();host.close();}
  });
});
