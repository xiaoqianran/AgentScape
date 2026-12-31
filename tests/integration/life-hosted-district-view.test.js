import {it,expect,vi} from 'vitest';

const {instances}=vi.hoisted(()=>({instances:[]}));
vi.mock('../../modules/world/runtime/systems/RenderingSystem.js',()=>({
  RenderingSystem:class{
    constructor(options){
      this.options=options;this.scene=options.scene;
      this.controls={addEventListener:vi.fn(),removeEventListener:vi.fn()};
      this.render=vi.fn();this.resize=vi.fn();
      this.observer=new options.ResizeObserverClass(()=>this.resize());
      instances.push(this);
    }
    async init(){}
    applyEnvironment(value){this.environment=value;}
    dispose(){this.observer.disconnect();this.disposal=Promise.resolve();}
  }
}));
import {mountHostedDistrictView} from '../../apps/life/domain/residents/HostedDistrictView.js';

it('projects only committed markers and coalesces redraw, resize and disposal without a simulation',async()=>{
  const pending=new Map(),base=vi.fn();
  let next=0,view;
  vi.stubGlobal('requestAnimationFrame',callback=>{pending.set(++next,callback);return next;});
  vi.stubGlobal('cancelAnimationFrame',id=>pending.delete(id));
  vi.stubGlobal('ResizeObserver',class{constructor(cb){this.cb=cb;}disconnect(){base();}});
  const draw=()=>{const callbacks=[...pending.values()];pending.clear();callbacks.forEach(fn=>fn(10));};
  try{
    view=await mountHostedDistrictView({});
    const host=instances.at(-1),marker=id=>host.scene.getObjectByName(id);
    const key=marker('music_hall_piano:key:60');
    expect(key.rotation.x).toBe(0);
    view.playKeys([{midi:60,velocity:.7,atMs:50}],.1);
    expect(key.rotation.x).toBeGreaterThan(.06);
    view.playKeys([],0);
    expect(key.rotation.x).toBe(0);
    expect(host.environment.id).toBe('life-district');
    expect(host.options.authoringStage).toBe(false);
    expect(marker('life_player').visible).toBe(false);
    const a={'life_player':[-7,0,.7],'life_resident_a':[13.3,0,.7]};
    view.update(a);expect(pending.size).toBe(1);draw();
    expect(marker('life_player').position.toArray()).toEqual([-7,.85,.7]);
    expect(marker('life_resident_a').visible).toBe(true);
    expect(marker('life_resident_b').visible).toBe(false);
    expect(host.render).toHaveBeenCalledTimes(1);
    view.update(a);expect(pending.size).toBe(0);
    expect(()=>view.update({...a,life_player:[4,0,0],foreign:[1,2,3]})).toThrow('HOSTED_DISTRICT_BAD_POSITIONS');
    expect(()=>view.update({life_player:[NaN,0,0]})).toThrow('HOSTED_DISTRICT_BAD_POSITIONS');
    expect(()=>view.update({life_player:Array(3)})).toThrow('HOSTED_DISTRICT_BAD_POSITIONS');
    expect(marker('life_player').position.x).toBe(-7);
    view.update({life_player:[7,0,.7]});expect(marker('life_resident_a').visible).toBe(false);draw();
    expect(host.render).toHaveBeenCalledTimes(2);
    const transforms={home_desk:{position:[-7,0,-1.6],quaternion:[0,0,0,1]},
      shop_counter:{position:[7,0,-1.65],quaternion:[0,0,0,1]},shop_lamp:{position:[7,1.08,-1.3],quaternion:[0,0,0,1]}};
    const lamp=marker('shop_lamp');expect(lamp.visible).toBe(false);
    view.update({life_player:[7,0,.7]},transforms);draw();
    expect(lamp.visible).toBe(true);expect(lamp.position.toArray()).toEqual([7,1.08,-1.3]);
    const installed={...transforms,shop_lamp:{position:[-7,1.08,-1.6],quaternion:[0,0,0,1]}};
    expect(()=>view.update(a,{...installed,shop_lamp:{position:[0,0,0],quaternion:[0,0,0,0]}})).toThrow('HOSTED_DISTRICT_BAD_OBJECTS');
    expect(marker('life_player').position.x).toBe(7);expect(lamp.position.x).toBe(7);
    view.update({life_player:[7,0,.7]},installed);draw();
    expect(marker('shop_lamp')).toBe(lamp);expect(lamp.position.x).toBe(-7);
    expect(host.scene.children.filter(o=>o.name==='shop_lamp')).toHaveLength(1);
    view.update({life_player:[7,0,.7]},installed);expect(pending.size).toBe(0);
    host.observer.cb();expect(host.resize).toHaveBeenCalledTimes(1);draw();
    expect(host.render).toHaveBeenCalledTimes(5);
    host.controls.addEventListener.mock.calls[0][1]();expect(pending.size).toBe(1);
    view.update(a,{life_satchel_0:{position:[16,.77,-1.6],quaternion:[0,0,0,1]}});
    expect(marker('life_satchel_0').visible).toBe(true);
    expect(marker('life_satchel_0').position.toArray()).toEqual([16,.77,-1.6]);
    expect(marker('life_cushion_0').visible).toBe(false);
    const stand='workshop_stand_0_life_satchel_turn';
    view.update(a,{[stand]:{position:[16,0,-1.6],quaternion:[0,0,0,1]}});
    expect(marker(stand).visible).toBe(true);
    expect(marker(stand).children).toHaveLength(3);
    expect(marker(stand).children[0].geometry.parameters.depth).toBeGreaterThan(.6);
    const current='workshop_stand_v2_0_life_satchel_turn';
    view.update(a,{[current]:{position:[16,0,-1.6],quaternion:[0,0,0,1]}});
    expect(marker(stand).visible).toBe(false);
    expect(marker(current).children).toHaveLength(10);
    const released=vi.fn();marker('life_player').geometry.addEventListener('dispose',released);
    await view.dispose();await view.dispose();
    expect(pending.size).toBe(0);expect(base).toHaveBeenCalledTimes(1);
    expect(released).toHaveBeenCalledTimes(1);
    expect(host.controls.removeEventListener).toHaveBeenCalledWith('change',expect.any(Function));
    view.update(a);expect(pending.size).toBe(0);
  }finally{await view?.dispose();vi.unstubAllGlobals();}
});
