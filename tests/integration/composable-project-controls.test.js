import {expect,it,vi} from 'vitest';
import {PointLight} from 'three';
import {createSession} from '../../application/createSession.js';
import {createBlankWorld} from '../../modules/world/content/blankWorld.js';

const invoke = async (scene,name,args={}) => scene.waitJob(scene.interact({
  action:'invoke',target:'desk',source:'project',name,args
}).id);

it('composes a switch, lock and custom action through one discoverable scene entity',async()=>{
  const {scene,world}=createSession(null,{environmentFactory:()=>createBlankWorld({id:'controls'})});
  await world.init();
  const lamp=new PointLight(0xffffff,0);
  try {
    const machine=scene.registerStateMachine({id:'desk',object:lamp,initialState:{powered:false,locked:true},
      controls:[
        {field:'powered',on:'turnOn',off:'turnOff',when:[{field:'locked',op:'eq',value:false}]},
        {field:'locked',on:'lock',off:'unlock'}
      ],
      onChange:state=>{lamp.intensity=state.powered?3:0;},
      verifyVisual:state=>lamp.intensity===(state.powered?3:0)
    });
    const execute=vi.fn(({tag})=>({tag,intensity:lamp.intensity}));
    const remove=scene.registerAction({target:'desk',name:'measure',
      parameters:{type:'object',properties:{tag:{type:'string'}},required:['tag'],additionalProperties:false},
      available:()=>machine.read().powered,execute,verify:({value})=>value.intensity===lamp.intensity});
    const list=()=>Object.fromEntries(scene.inspect('desk').capabilities.map(c=>[c.name,c.available]));
    expect(list()).toEqual({turnOn:false,turnOff:false,lock:false,unlock:true,measure:false});
    expect((await invoke(scene,'turnOn')).status).toBe('failed');
    expect((await invoke(scene,'measure',{tag:'off'})).status).toBe('failed');
    expect(execute).not.toHaveBeenCalled();
    expect(lamp.intensity).toBe(0);
    expect((await invoke(scene,'unlock')).result.verification.status).toBe('verified');
    expect((await invoke(scene,'turnOn')).result.verification.status).toBe('verified');
    expect(lamp.intensity).toBe(3);
    expect(list()).toMatchObject({turnOn:false,turnOff:true,measure:true});
    expect((await invoke(scene,'measure',{tag:42})).status).toBe('failed');
    expect(execute).not.toHaveBeenCalled();
    expect((await invoke(scene,'measure',{tag:'manual'})).result.verification.status).toBe('verified');
    expect(execute).toHaveBeenCalledTimes(1);
    expect((await invoke(scene,'turnOff')).result.verification.status).toBe('verified');
    expect(lamp.intensity).toBe(0);
    remove();
    expect(list()).not.toHaveProperty('measure');
    machine.dispose();
  } finally {scene.close();world.dispose();lamp.dispose();}
});

it('rejects a conflicting machine before running its visual initialization',async()=>{
  const {scene,world}=createSession(null,{environmentFactory:()=>createBlankWorld({id:'registration'})});
  await world.init();
  const lamp=new PointLight(0xffffff,3);
  try {
    scene.registerEntity({id:'desk',object:lamp,read:()=>({intensity:lamp.intensity})});
    const onChange=vi.fn(()=>{lamp.intensity=0;});
    expect(()=>scene.registerStateMachine({id:'desk',object:lamp,onChange,
      initialState:{on:false},transitions:[{name:'enable',effects:[{field:'on',op:'set',value:true}]}]
    })).toThrow('PROJECT_ENTITY_CONFLICT');
    expect(onChange).not.toHaveBeenCalled();
    expect(lamp.intensity).toBe(3);
  } finally {scene.close();world.dispose();lamp.dispose();}
});
