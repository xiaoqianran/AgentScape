import { describe, expect, it, vi } from 'vitest';
import { createAssetModule } from '../../modules/asset/AssetModule.js';
import { AssetManifestStore } from '../../modules/asset/persistence/AssetManifestStore.js';

const manifest = {
  id:'fixture_asset', type:'object', source:{kind:'builtin'}, actions:['move'],
  physics:{body:'fixed',colliders:[]}
};
const compiledManifest = {
  id:'persisted_asset', type:'object', label:'Persisted Asset',
  source:{kind:'compiled',key:'persisted_asset'}, actions:['move'],
  physics:{body:'fixed',colliders:[]}
};

describe('createAssetModule', () => {
  it('exposes explicit registry and loader boundaries', () => {
    const module=createAssetModule({manifests:{fixture_asset:manifest},manifestStore:null});
    expect(module.loader.compiledStore).toBe(module.compiledStore);
    expect(module.loader.registry).toBe(module.registry);
    expect(module.catalog.registry).toBe(module.registry);
    expect(module.library.assetRegistry).toBe(module.registry);
    expect(module.manager).toBeUndefined();
    expect(module.artifacts).toBeUndefined();
    expect(module.artifactRegistry).toBeUndefined();
    expect(module.byteStore).toBeUndefined();
    expect(typeof module.produceAsset).toBe('function');
    expect(typeof module.configureProduction).toBe('function');
    expect(typeof module.hydrate).toBe('function');
    expect(typeof module.registerManifest).toBe('function');
    expect(module.catalog.resolveExisting('fixture')).toMatchObject({status:'found',assets:[{id:'fixture_asset'}]});
  });

  it('accepts an externally supplied compiled store without changing Asset ownership semantics', () => {
    const compiledStore={get:async()=>null};
    const module=createAssetModule({manifests:{},compiledStore,manifestStore:null});
    expect(module.compiledStore).toBe(compiledStore);
    expect(module.loader.compiledStore).toBe(compiledStore);
    expect(module.manager).toBeUndefined();
  });

  it('hydrates persisted compiled manifests into a fresh AssetRegistry once', async () => {
    const manifestStore={list:vi.fn(async()=>[compiledManifest]),put:vi.fn()};
    const module=createAssetModule({manifests:{},manifestStore});
    await expect(module.hydrate()).resolves.toEqual({manifests:1,restored:1});
    expect(module.registry.getManifest('persisted_asset')).toMatchObject({source:{kind:'compiled',key:'persisted_asset'}});
    await module.hydrate();
    expect(manifestStore.list).toHaveBeenCalledOnce();
  });

  it('persists compiled manifests registered through the AssetModule boundary', async () => {
    const manifestStore={list:vi.fn(async()=>[]),put:vi.fn(async()=> 'persisted_asset')};
    const module=createAssetModule({manifests:{},manifestStore});
    await expect(module.registerManifest(compiledManifest)).resolves.toBe(true);
    expect(manifestStore.put).toHaveBeenCalledWith(expect.objectContaining({id:'persisted_asset'}));
  });

  it('does not persist builtin manifests', async () => {
    const manifestStore={list:vi.fn(async()=>[]),put:vi.fn()};
    const module=createAssetModule({manifests:{},manifestStore});
    await module.registerManifest(manifest);
    expect(manifestStore.put).not.toHaveBeenCalled();
  });

  it('preserves the last readable revision when a durable replacement fails', async () => {
    const store = new AssetManifestStore({ indexedDBImpl: null });
    const assets = createAssetModule({ manifests: {}, manifestStore: store });
    await assets.registerManifest(compiledManifest);
    const replacement = { ...compiledManifest, label: 'New revision' };
    vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('offline'));
    await expect(assets.registerManifest(replacement, { replace: true })).rejects.toThrow('offline');
    expect(assets.getManifest(compiledManifest.id)).toEqual(compiledManifest);
    expect(await store.list()).toEqual([compiledManifest]);
    await expect(assets.registerManifest(replacement, { replace: true })).resolves.toBe(true);
    expect(assets.getManifest(compiledManifest.id)).toEqual(replacement);
    expect(await store.list()).toEqual([replacement]);
  });

  it('holds only the pending asset ID and checks queued conflicts before persisting', async () => {
    const store = new AssetManifestStore({ indexedDBImpl: null });
    const assets = createAssetModule({ manifests: {}, manifestStore: store });
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const put = store.put.bind(store);
    const write = vi.spyOn(store, 'put').mockImplementationOnce(async (value) => {
      entered.resolve();
      await release.promise;
      return put(value);
    });
    const first = assets.registerManifest(compiledManifest);
    await entered.promise;
    try {
      expect(assets.hasAsset(compiledManifest.id)).toBe(false);
      expect(() => assets.registry.removeManifest(compiledManifest.id)).toThrow(expect.objectContaining({ code: 'ASSET_MANIFEST_BUSY' }));
      expect(() => assets.registry.registerManifest(compiledManifest, { replace: true })).toThrow(expect.objectContaining({ code: 'ASSET_MANIFEST_BUSY' }));
      const otherAsset = { ...compiledManifest, id: 'other_asset', source: { kind: 'compiled', key: 'other_asset' } };
      await expect(assets.registerManifest(otherAsset)).resolves.toBe(true);
      const identical = assets.registerManifest(compiledManifest);
      const conflict = expect(assets.registerManifest({ ...compiledManifest, label: 'Conflict' })).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });
      release.resolve();
      await expect(first).resolves.toBe(true);
      await expect(identical).resolves.toBe(false);
      await conflict;
      expect(write.mock.calls.map(([value]) => value.id)).toEqual([compiledManifest.id, 'other_asset', compiledManifest.id]);
      expect(assets.getManifest(compiledManifest.id)).toEqual(compiledManifest);
      expect(assets.registry.removeManifest(compiledManifest.id)).toBe(true);
    } finally { release.resolve(); }
  });
});

it('coalesces concurrent hydration without sharing registries across AssetModules',async()=>{
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const manifestStore={list:vi.fn(()=>pending),put:vi.fn()};
  const first=createAssetModule({manifests:{},manifestStore,libraryStore:null});
  const a=first.hydrate(),b=first.hydrate();
  expect(manifestStore.list).toHaveBeenCalledOnce();
  release([compiledManifest]);
  expect(await Promise.all([a,b])).toEqual([{manifests:1,restored:1},{manifests:1,restored:1}]);
  const second=createAssetModule({manifests:{},manifestStore,libraryStore:null});
  await second.hydrate();
  expect(second.registry).not.toBe(first.registry);
  expect(manifestStore.list).toHaveBeenCalledTimes(2);
});

it('allows hydration to retry after a failed durable read',async()=>{
  const manifestStore={list:vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([compiledManifest]),put:vi.fn()};
  const assets=createAssetModule({manifests:{},manifestStore,libraryStore:null});
  await expect(assets.hydrate()).rejects.toThrow('offline');
  await expect(assets.hydrate()).resolves.toEqual({manifests:1,restored:1});
});
