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
    host.observer.cb();expect(host.resize).toHaveBeenCalledTimes(1);draw();
    expect(host.render).toHaveBeenCalledTimes(3);
    host.controls.addEventListener.mock.calls[0][1]();expect(pending.size).toBe(1);
    const released=vi.fn();marker('life_player').geometry.addEventListener('dispose',released);
    await view.dispose();await view.dispose();
    expect(pending.size).toBe(0);expect(base).toHaveBeenCalledTimes(1);
    expect(released).toHaveBeenCalledTimes(1);
    expect(host.controls.removeEventListener).toHaveBeenCalledWith('change',expect.any(Function));
    view.update(a);expect(pending.size).toBe(0);
  }finally{await view?.dispose();vi.unstubAllGlobals();}
});
