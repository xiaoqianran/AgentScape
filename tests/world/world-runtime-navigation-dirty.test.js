import { expect, it, vi } from 'vitest';
import { WorldRuntime } from '../../modules/world/runtime/WorldRuntime.js';

it('invalidates static navigation when the editor commits a fixed-object transform', () => {
  const record={manifest:{physics:{body:'fixed'}}};
  const runtime={
    history:{suspended:false,commit:vi.fn()},
    sceneGraph:{changed:vi.fn()},
    snapshot:vi.fn(()=>({})),
    store:{has:vi.fn(()=>true),get:vi.fn(()=>record)},
    navigation:{invalidateIfStatic:vi.fn()},
    invalidateNavigationForObject:WorldRuntime.prototype.invalidateNavigationForObject
  };
  WorldRuntime.prototype.commitMutation.call(runtime,{source:'editor',id:'wall_1',mode:'translate'});
  expect(runtime.navigation.invalidateIfStatic).toHaveBeenCalledWith(record,'editor.transform');
  expect(runtime.history.commit).toHaveBeenCalledOnce();
});

it('skips static navigation invalidation for dormant transforms',()=>{
  const record={active:false,manifest:{physics:{body:'fixed'}}};
  const runtime={store:{has:()=>true,get:()=>record},navigation:{invalidateIfStatic:vi.fn()}};
  expect(WorldRuntime.prototype.invalidateNavigationForObject.call(runtime,'wall')).toBe(false);
  expect(runtime.navigation.invalidateIfStatic).not.toHaveBeenCalled();
});
