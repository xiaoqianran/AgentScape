import { describe, expect, it } from 'vitest';
import { DEFAULT_ENVIRONMENT, ENVIRONMENTS, resolveEnvironment } from '../../modules/world/content/environments.js';

describe('Environment catalog',()=>{
  it('keeps curated worlds as content metadata instead of Runtime branches',()=>{
    expect(ENVIRONMENTS.map((item)=>item.id)).toEqual(['valley-common','cloudland-workshop','tide-harbor','suzhou-garden','yuanmingyuan-western-mansions','magic-cabin','woodland-workshop','grand-urban-block']);
    expect(new Set(ENVIRONMENTS.map((item)=>item.id)).size).toBe(ENVIRONMENTS.length);
    for(const item of ENVIRONMENTS){
      expect(typeof item.load).toBe('function');
      expect(item.bootstrap.agent).toEqual(expect.any(Array));
      if (item.bootstrap.cabinet) expect(item.bootstrap.cabinet).toEqual(expect.any(Array));
    }
  });

  it('uses the configured default world for unknown links',()=>{
    expect(resolveEnvironment('grand-urban-block').id).toBe('grand-urban-block');
    expect(resolveEnvironment('does-not-exist')).toBe(DEFAULT_ENVIRONMENT);
    for(const removedId of ['blank-world','house-world','house-door-world','mistwood-sanctuary','alien-frontier','industrial-cabinet-lab','ruined-courtyard','monument-hall']){
      expect(resolveEnvironment(removedId)).toBe(DEFAULT_ENVIRONMENT);
    }
  });

  it('lazy-loads only the selected pack factory contract',async()=>{
    const definition=resolveEnvironment('grand-urban-block');
    const factory=await definition.load();
    expect(typeof factory).toBe('function');
    const world=factory({loadAssets:false});
    expect(world.id).toBe('grand-urban-block');
    world.dispose();
  });


  it('requires every curated environment pack to expose deterministic composer layout bounds',async()=>{
    for(const definition of ENVIRONMENTS){
      if (definition.cabin) continue; // Canvas-backed content is exercised with a scoped host in magic-cabin.test.js.
      const factory=await definition.load();
      const world=factory({loadAssets:false});
      expect(world.layout).toMatchObject({
        bounds:{min:[expect.any(Number),expect.any(Number)],max:[expect.any(Number),expect.any(Number)]},
        groundY:expect.any(Number),margin:expect.any(Number)
      });
      expect(world.layout.bounds.min[0]).toBeLessThan(world.layout.bounds.max[0]);
      expect(world.layout.bounds.min[1]).toBeLessThan(world.layout.bounds.max[1]);
      world.dispose();
    }
  }, 30000);

});
