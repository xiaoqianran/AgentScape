import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AuthoringWorldController } from '../../apps/studio/authoring/AuthoringWorldController.js';
import { AuthoringWorldStore } from '../../apps/studio/persistence/AuthoringWorldStore.js';
import { createWorldAuthoringContext } from '../../application/createWorldAuthoringContext.js';
import { RenderingSystem } from '../../modules/world/runtime/systems/RenderingSystem.js';

function createAuthoring() {
  const scene = new THREE.Scene();
  const rendering = new RenderingSystem({ container:{}, scene });
  const authoring = createWorldAuthoringContext({ rendering });
  authoring.testRendering = rendering;
  return authoring;
}

describe('AuthoringWorldController', () => {
  it('implements new/open/save/save-as and dirty state against the last saved document', async () => {
    const authoring = createAuthoring();
    const memory = new Map();
    const store = new AuthoringWorldStore({
      indexedDBImpl:null,
      memory,
      now:() => '2026-09-18T00:00:00.000Z'
    });

    const ids = ['world_a', 'world_b'];
    const controller = new AuthoringWorldController({
      authoring,
      store,
      idFactory:() => ids.shift()
    });

    expect(controller.status()).toMatchObject({
      id:null,
      name:'Untitled World',
      persisted:false,
      dirty:false
    });

    await authoring.run(`
      const house = new THREE.Group();
      house.name = 'house';
      house.userData.authoringId = 'house';
      scene.add(house);
    `);

    expect(controller.isDirty()).toBe(true);

    const observed = [];
    controller.onStatusChange(() => observed.push(controller.status()));
    const first = await controller.save({ name:'Garden' });
    expect(observed.at(-1)).toMatchObject({id:'world_a',dirty:false});
    expect(first.id).toBe('world_a');
    expect(controller.status()).toMatchObject({
      id:'world_a',
      name:'Garden',
      persisted:true,
      dirty:false
    });

    controller.restoreOverlayPresentation();
    expect(controller.status()).toMatchObject({ id:'world_a', active:false });
    await controller.openWorld('world_a');
    expect(controller.status()).toMatchObject({ id:'world_a', active:true });

    authoring.get('house').position.x = 5;
    expect(controller.isDirty()).toBe(true);

    const second = await controller.saveAs({ name:'Garden Copy' });
    expect(observed.at(-1)).toMatchObject({id:'world_b',dirty:false});
    expect(second.id).toBe('world_b');
    expect(controller.isDirty()).toBe(false);
    expect((await controller.list()).map(item => item.id).sort()).toEqual(['world_a','world_b']);

    await controller.newWorld();
    expect(authoring.testRendering.authoringScenes.get(authoring.scene)).toBe('replace');
    expect(controller.status()).toMatchObject({
      id:null,
      name:'Untitled World',
      persisted:false,
      dirty:false
    });
    expect(authoring.get('house')).toBeNull();

    await controller.openWorld('world_a');
    expect(authoring.testRendering.authoringScenes.get(authoring.scene)).toBe('replace');
    expect(controller.status()).toMatchObject({
      id:'world_a',
      name:'Garden',
      persisted:true,
      dirty:false
    });
    expect(authoring.get('house')).toBeTruthy();
    expect(authoring.get('house').position.x).toBe(0);

    const renamed = await controller.renameWorld('world_a', 'Garden Renamed');
    expect(renamed.name).toBe('Garden Renamed');
    expect(controller.status().name).toBe('Garden Renamed');
    await expect(controller.removeWorld('world_a')).rejects.toThrow('当前正在编辑的草稿不能删除');
    expect(await controller.removeWorld('world_b',second.version)).toBe(true);
    expect((await controller.list()).map(item => item.id)).toEqual(['world_a']);
  });
  it('does not create a save revision when persistence fails', async () => {
    const authoring = createAuthoring();
    const controller = new AuthoringWorldController({
      authoring,
      store:{
        save:async () => { throw new Error('disk full'); },
        load:async () => null,
        list:async () => []
      },
      idFactory:() => 'broken_world'
    });

    const node = new THREE.Group();
    node.name = 'unsaved';
    node.userData.authoringId = 'unsaved';
    authoring.scene.add(node);

    const historyCount = authoring.history().length;

    await expect(controller.save({ name:'Broken' })).rejects.toThrow('disk full');
    expect(authoring.history()).toHaveLength(historyCount);
    expect(controller.status()).toMatchObject({
      id:null,
      persisted:false,
      dirty:true
    });
  });

});

it('rejects stale editor saves and save-as collisions',async()=>{
 const memory=new Map();
 const editor=()=>new AuthoringWorldController({authoring:createAuthoring(),idFactory:()=>'shared',store:new AuthoringWorldStore({indexedDBImpl:null,memory})});
 const a=editor(),b=editor();
 await a.save({name:'initial'});
 await b.openWorld('shared');
 await a.save({name:'winner'});
 await expect(b.save({name:'stale'})).rejects.toMatchObject({code:'PROJECT_STORAGE_CONFLICT'});
 await expect(b.renameWorld('shared','stale')).rejects.toMatchObject({code:'PROJECT_STORAGE_CONFLICT'});
 await expect(b.saveAs({id:'shared'})).rejects.toMatchObject({code:'PROJECT_STORAGE_CONFLICT'});
 expect(memory.get('shared')).toMatchObject({version:2,name:'winner'});
});
