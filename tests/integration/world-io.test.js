import { exportWorldArchive, importWorldArchive } from '../../application/scene/WorldArchive.js';
import { entityPages } from '../../application/scene/WorldEntityCells.js';
import { it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createSession } from '../../application/createSession.js';
import { createMonumentHall } from '../../modules/world/content/monumentHall.js';
import { WorldStorage } from '../../application/scene/WorldStorage.js';
import { WorldDiskStorage } from '../../apps/shared/node/WorldDiskStorage.js';
import { EnvironmentPlugins } from '../../application/scene/WorldDocument.js';
import { exportWorld, prepareWorld } from '../../application/scene/WorldIO.js';

it('prepares separately, rejects budgets without mutation, and commits stable entity state', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'agentscape-world-io-'));
  const session = createSession(null, { environmentFactory: () => createMonumentHall({ loadAssets: false }) });
  await session.world.init();
  const { world, scene } = session;
  const plugins = new EnvironmentPlugins().register('monument-hall', { create: () => createMonumentHall({ loadAssets: false }) });
  try {
    await scene.addModel({ id: 'cup', asset: 'builtin://cup', position: [3, 1, 2] });
    world.store.get('cup').state.custom = 'saved';
    const storage = new WorldStorage(await new WorldDiskStorage(directory).initialize());
    const root = await exportWorld(world, storage);
    await scene.setTransform({ id: 'cup', transform: { position: [4, 1, 2] } });
    const before = world.snapshot();
    await expect(prepareWorld(storage, root, { plugins, maxActiveEntities: 0 })).rejects.toThrow('WORLD_ACTIVATION_BUDGET');
    expect(world.snapshot()).toEqual(before);
    const prepared = await prepareWorld(storage, root, { plugins, active: 'none' });
    expect(world.snapshot()).toEqual(before);
    await prepared.commit(world);
    expect(world.store.size).toBe(1); expect(world.store.get('cup').active).toBe(false);
    expect(world.store.get('cup').object.position.toArray()).toEqual([3, 1, 2]);
    expect(world.physics.getPosition('cup')).toBeNull();
    await world.setObjectActive('cup', true);
    expect(world.physics.getPosition('cup')).toEqual([3, 1, 2]);
    expect(world.store.get('cup').state.custom).toBe('saved');
    await world.setObjectActive('cup', false);
    expect(world.store.size).toBe(1); expect(world.physics.getPosition('cup')).toBeNull();
    await expect(prepared.commit(world)).rejects.toThrow('WORLD_PREPARED_STATE');
  } finally { scene.close(); world.dispose(); await rm(directory, { recursive: true, force: true }); }
});

it('keeps dynamic activation on the live obstacle path and invalidates fixed geometry only',async()=>{
  const session=createSession(null,{environmentFactory:()=>createMonumentHall({loadAssets:false})});
  await session.world.init();
  const {world,scene}=session;
  try{
    await world.spawn('cup',{id:'dynamic',active:false});
    await world.spawn('table',{id:'fixed',active:false});
    expect(world.store.get('dynamic').manifest.physics.body).toBe('dynamic');
    expect(world.store.get('fixed').manifest.physics.body).toBe('fixed');
    const revision=world.navigation.revision;
    await world.setObjectActive('dynamic',true);
    expect(world.navigation.revision).toBe(revision);
    await world.setObjectActive('dynamic',false);
    expect(world.navigation.revision).toBe(revision);
    await world.setObjectActive('fixed',true);
    expect(world.navigation.revision).toBe(revision+1);
    await world.setObjectActive('fixed',false);
    expect(world.navigation.revision).toBe(revision+2);
  }finally{scene.close();world.dispose();}
});

it('tracks replacement objects through dormancy, failed activation and retry', async () => {
  const { world, scene } = createSession(null, {
    environmentFactory: () => createMonumentHall({ loadAssets: false }),
    partition: { focusId: 'focus', radius: 5 },
  });
  try {
    await world.init();
    await scene.addModel({ id: 'focus', asset: 'builtin://cup', position: [0, 1, 0] });
    await scene.addModel({ id: 'prop', asset: 'builtin://cup', position: [8, 1, 0] });
    const record = world.store.get('prop');
    const original = record.object;
    expect(world.activeEntityIds().has('prop')).toBe(false);
    await world.setObjectActive('prop', false);
    expect(Object.getOwnPropertyDescriptor(original.position, 'x').value).toBe(8);
    const placeholder = record.object;
    const restore = world.restoreObjectState;
    world.restoreObjectState = () => { throw new Error('restore failed'); };
    await expect(world.setObjectActive('prop', true)).rejects.toThrow('restore failed');
    world.restoreObjectState = restore;
    expect(record.object).toBe(placeholder);
    placeholder.position.x = 3;
    world.activeEntityIds();
    expect(world.partition.positions.get('prop')[0]).toBe(8); // visual edit cannot change world authority
    world.applyObjectTransform('prop',{position:[3,1,0]});
    world.activeEntityIds();
    expect(world.partition.positions.get('prop')[0]).toBe(3);
    await world.setObjectActive('prop', true);
    expect(record.object.position.x).toBe(3);
    world.applyObjectTransform('prop',{position:[9,1,0]});
    expect(world.activeEntityIds().has('prop')).toBe(false);
    world.applyObjectTransform('prop',{position:[2,1,0]});
    expect(world.activeEntityIds().has('prop')).toBe(true);
  } finally { scene.close(); world.dispose(); }
});

it('reads individual logical cells, reuses unchanged pages and restores global order', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'agentscape-cells-'));
  const create = () => createMonumentHall({ loadAssets: false });
  const { scene, world } = createSession(null, { environmentFactory: create, partition: { cellSize: 4 } });
  const plugins = new EnvironmentPlugins().register('monument-hall', { create });
  try {
    await world.init();
    const storage = new WorldStorage(await new WorldDiskStorage(directory).initialize());
    for (const [id,x] of [['a',-1],['b',4],['c',-3]])
      await scene.addModel({ id, asset: 'builtin://cup', position: [x,1,0] });
    async function save() {
      const root = await exportWorld(world, storage);
      const ref = (await storage.node(root)).data.entities;
      const index = (await storage.node(ref)).data.pages;
      const hashes = new Map();
      for await (const page of storage.pages(index, 'entity-index'))
        for (const cell of page) hashes.set(cell.key, cell.resource.hash);
      return { root, ref, hashes };
    }
    const first = await save();
    world.store.get('b').state.custom = 'changed';
    const second = await save();
    expect(second.hashes.get('-1,0')).toBe(first.hashes.get('-1,0'));
    expect(second.hashes.get('1,0')).not.toBe(first.hashes.get('1,0'));
    const records = [];
    for await (const page of entityPages(storage, second.ref, { keys: new Set(['-1,0']) })) records.push(...page);
    expect(records.map(item => item.id)).toEqual(['a','c']);
    const chunks = [];
    await exportWorldArchive(storage, second.root, { write: bytes => chunks.push(bytes) });
    const destination = new WorldStorage(await new WorldDiskStorage(path.join(directory, 'copy')).initialize());
    async function* source() { yield* chunks; }
    const imported = await importWorldArchive(destination, source());
    const prepared = await prepareWorld(destination, imported.root, { plugins, activeCells: new Set(['1,0']) });
    expect(prepared.summary.activeEntities).toBe(1);
    await prepared.commit(world);
    expect(world.store.list().map(([id]) => id)).toEqual(['a','b','c']);
    expect(world.store.get('a').active).toBe(false);
    expect(world.store.get('b').active).toBe(true);
    expect(world.store.get('b').state.custom).toBe('changed');
  } finally { scene.close(); world.dispose(); await rm(directory, { recursive: true, force: true }); }
});

it('evicts before loading a closer managed prop and retains logical state under a one-prop budget', async () => {
  const { world, scene } = createSession(null, {
    environmentFactory: () => createMonumentHall({loadAssets:false}),
    partition: { focusId:'focus', radius:5, residency:{ costs:new Map([['left',100],['right',100]]), maxBytes:100 } },
  });
  try {
    await world.init();
    await world.spawn('agent',{id:'focus'});
    await world.spawn('chair',{id:'left',position:[-2,0,0]});
    await world.spawn('chair',{id:'right',position:[8,0,0]});
    world.store.get('right').state.custom = 'persisted';
    const step = async () => { scene.step(); await world.residency.pending; };
    await step();
    expect(world.store.get('right').active).toBe(false);
    expect(world.residency.usedBytes).toBe(100);
    world.applyObjectTransform('focus',{position:[7,0,0]});
    await step();
    expect(world.store.get('left').active).toBe(false);
    expect(world.residency.usedBytes).toBe(0);
    await step();
    expect(world.store.get('right').active).toBe(true);
    expect(world.store.get('right').state.custom).toBe('persisted');
    expect(world.residency.usedBytes).toBe(100);
  } finally { scene.close(); world.dispose(); }
});

it('discards an in-flight prop load when the focus leaves its partition', async () => {
  const { world, scene } = createSession(null, {
    environmentFactory: () => createMonumentHall({loadAssets:false}),
    partition: { focusId:'focus', radius:4, residency:{ costs:new Map([['prop',80]]), maxBytes:100 } },
  });
  try {
    await world.init();
    await world.spawn('agent',{id:'focus'});
    await world.spawn('chair',{id:'prop',position:[2,0,0],active:false});
    const instantiate = world.assetModule.instantiate.bind(world.assetModule);
    const gate = Promise.withResolvers();
    world.assetModule.instantiate = async id => { await gate.promise; return instantiate(id); };
    scene.step();
    expect(world.residency.loading).toBe('prop');
    world.applyObjectTransform('focus',{position:[10,0,0]});
    scene.step();
    gate.resolve();
    await world.residency.pending;
    expect(world.store.get('prop').active).toBe(false);
    expect(world.physics.getPosition('prop')).toBeNull();
    expect(world.residency.usedBytes).toBe(0);
    world.applyObjectTransform('focus',{position:[0,0,0]});
    scene.step();
    await world.residency.pending;
    expect(world.store.get('prop').active).toBe(true);
  } finally { scene.close(); world.dispose(); }
});
