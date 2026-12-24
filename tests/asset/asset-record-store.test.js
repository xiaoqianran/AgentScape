import { describe, it, expect, vi } from 'vitest';
import { AssetManifestStore } from '../../modules/asset/persistence/AssetManifestStore.js';
import { LocalAssetLibraryStore } from '../../modules/asset/persistence/LocalAssetLibraryStore.js';
import { CompiledAssetStore } from '../../modules/asset/persistence/CompiledAssetStore.js';

describe('asset record persistence', () => {
  it.each([[AssetManifestStore, 'id'], [LocalAssetLibraryStore, 'assetId']])('%s isolates stored and returned records', async (Store, key) => {
    const store = new Store({ indexedDBImpl: null });
    const value = { [key]: 'key', data: [1] };
    expect(await store.put(value)).toBe('key');
    value.data[0] = 2;
    (await store.list())[0].data[0] = 3;
    expect((await store.list())[0].data).toEqual([1]);
    if (store.get) {
      (await store.get('key')).data[0] = 4;
      expect((await store.get('key')).data).toEqual([1]);
      expect(await store.get('missing')).toBeNull();
    }
    expect(await store.delete('key')).toBe(true);
    expect(await store.delete('key')).toBe(false);
  });

  it.each([[AssetManifestStore, 'agentscape-asset-manifests'], [LocalAssetLibraryStore, 'agentscape-asset-library'], [CompiledAssetStore, 'agentscape-assets']])('%s opens the v1 database without swallowing errors', async (Store, name) => {
    const error = new Error('open failed');
    const request = { error };
    const open = vi.fn(() => request);
    const store = new Store({ indexedDBImpl: { open } });
    const outcome = store.open();
    expect(open).toHaveBeenCalledWith(name, 1);
    request.onerror();
    await expect(outcome).rejects.toBe(error);
  });

  it('rejects a blocked v1 open without falling back to memory and closes any late success', async () => {
    const db = { close: vi.fn() };
    const request = { result: db, transaction: { abort: vi.fn() } };
    const store = new AssetManifestStore({ indexedDBImpl: { open: () => request } });
    const pending = store.put({ id: 'key' });
    expect(request.onblocked).toBeTypeOf('function');
    const outcome = expect(pending).rejects.toMatchObject({ code: 'ASSET_DATABASE_BLOCKED' });
    request.onblocked();
    await outcome;
    expect(store.memory.size).toBe(0);
    request.onupgradeneeded();
    expect(request.transaction.abort).toHaveBeenCalledOnce();
    request.onsuccess();
    expect(db.close).toHaveBeenCalledOnce();
  });

  it.each(['oncomplete', 'onabort'])('waits for transaction %s before returning and closes the connection', async event => {
    const error = new Error('transaction aborted');
    const put = vi.fn();
    const tx = { objectStore: () => ({ put }), error };
    const db = { transaction: vi.fn(() => tx), close: vi.fn() };
    const store = new LocalAssetLibraryStore();
    store.open = async () => db;
    const outcome = store.put({ assetId: 'key' });
    await Promise.resolve();
    expect(db.transaction).toHaveBeenCalledWith('entries', 'readwrite');
    expect(put).toHaveBeenCalledWith({ assetId: 'key' }, 'key');
    expect(db.close).not.toHaveBeenCalled();
    tx[event]();
    if (event === 'onabort') await expect(outcome).rejects.toBe(error);
    else await expect(outcome).resolves.toBe('key');
    expect(db.close).toHaveBeenCalledTimes(1);
    expect(store.memory.size).toBe(0);
  });
});
