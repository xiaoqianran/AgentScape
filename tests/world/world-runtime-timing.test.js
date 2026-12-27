import { describe, expect, it, vi } from 'vitest';
import { WorldRuntime } from '../../modules/world/runtime/WorldRuntime.js';

describe('WorldRuntime simulation boundary', () => {
  it('advances environment interactions before locomotion and physics in the same fixed tick',()=>{
    const order=[];
    const runtime={ready:true,environment:{step:(dt,systems)=>{expect(dt).toBe(1/60);expect(systems.physics).toBe(runtime.physics);expect(systems.tick).toBe(42);order.push('environment');}},locomotion:{update:()=>order.push('locomotion')},physics:{step:()=>{order.push('physics');return false;}},store:{}};
    WorldRuntime.prototype.stepSimulation.call(runtime,1/60,{tick:42});
    expect(order).toEqual(['environment','locomotion','physics']);
  });
  it('advances optional authored clouds once at the same fixed tick',()=>{
    const order=[];
    const advance=vi.fn(tick=>{expect(tick).toBe(42);order.push('clouds');});
    const runtime={ready:true,environment:{step:()=>order.push('environment')},
      presentation:{cloudWeather:{advance}},
      locomotion:{update:()=>order.push('locomotion')},physics:{step:()=>{order.push('physics');return false;}},store:{}};
    WorldRuntime.prototype.stepSimulation.call(runtime,1/60,{tick:42});
    expect(advance).toHaveBeenCalledExactlyOnceWith(42);
    expect(order).toEqual(['environment','clouds','locomotion','physics']);
  });
  it('preserves locomotion → physics → interaction order inside one fixed simulation tick', () => {
    const order=[];
    const runtime = {
      ready:true,
      locomotion:{ update:vi.fn(()=>order.push('locomotion')) },
      physics:{ step:vi.fn(()=>{order.push('physics'); return true;}) },
      store:{},
      sceneGraph:{ invalidate:vi.fn(()=>order.push('invalidate')) },
      interactions:{ update:vi.fn(()=>order.push('interaction')) }
    };

    WorldRuntime.prototype.stepSimulation.call(runtime, 1/60);

    expect(runtime.locomotion.update).toHaveBeenCalledWith(1/60);
    expect(runtime.physics.step).toHaveBeenCalledWith(1/60,runtime.store);
    expect(runtime.interactions.update).toHaveBeenCalledWith(1/60);
    expect(order).toEqual(['locomotion','physics','invalidate','interaction']);
  });
  it.each([{ready:false},{ready:true,disposed:true},{ready:true,restoring:true},
    {ready:true,writesFrozen:true},{ready:true,faultCode:'FAULT'}])(
    'does not advance a runtime outside its writable lifecycle: %j',flags=>{
      const step=vi.fn();
      const runtime={...flags,environment:{step},physics:{step}};
      expect(WorldRuntime.prototype.stepSimulation.call(runtime,1/60)).toBe(false);
      expect(step).not.toHaveBeenCalled();
    });

});
