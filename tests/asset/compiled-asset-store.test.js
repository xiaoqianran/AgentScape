import { expect, it, vi } from 'vitest';
import { CompiledAssetStore } from '../../modules/asset/persistence/CompiledAssetStore.js';

it('falls back to in-memory persistence when IndexedDB is unavailable', async () => {
  const store = new CompiledAssetStore({ indexedDBImpl: null });
  await store.put('a', new Uint8Array([1,2,3]), { name:'test' });
  expect(await store.has('a')).toBe(true);
  expect(Array.from((await store.get('a')).bytes)).toEqual([1,2,3]);
  await store.delete('a');
  expect(await store.has('a')).toBe(false);
});

it.each([
  ['put', 'oncomplete'], ['delete', 'oncomplete'],
  ['put', 'onabort'], ['delete', 'onabort'], ['put', 'onerror'], ['delete', 'onerror']
])('compiled %s waits for %s, then closes without memory fallback', async (method, event) => {
  const error = new Error('transaction failed');
  const request = vi.fn();
  const tx = { objectStore: () => ({ [method]: request }), error };
  const db = { transaction: vi.fn(() => tx), close: vi.fn() };
  const store = new CompiledAssetStore();
  store.open = async () => db;
  const write = store[method]('key', new Uint8Array([1, 2]));
  await Promise.resolve();
  expect(db.transaction).toHaveBeenCalledWith('compiled-glb', 'readwrite');
  expect(request).toHaveBeenCalledOnce();
  expect(db.close).not.toHaveBeenCalled();
  expect(tx[event]).toBeTypeOf('function');
  const outcome = event === 'oncomplete'
    ? expect(write).resolves.toBe(method === 'put' ? 'key' : true)
    : expect(write).rejects.toBe(error);
  tx[event]();
  await outcome;
  expect(db.close).toHaveBeenCalledOnce();
  expect(store.memory.size).toBe(0);
});

it('keeps concurrent compiled writes on their own connections', async () => {
  const txs = [{ objectStore: () => ({ put: vi.fn() }) }, { objectStore: () => ({ put: vi.fn() }) }];
  const dbs = txs.map(tx => ({ transaction: () => tx, close: vi.fn() }));
  const store = new CompiledAssetStore();
  store.open = vi.fn().mockResolvedValueOnce(dbs[0]).mockResolvedValueOnce(dbs[1]);
  const first = store.put('first', new Uint8Array([1]));
  const second = store.put('second', new Uint8Array([2]));
  await Promise.resolve();
  txs[1].oncomplete();
  await expect(second).resolves.toBe('second');
  expect(dbs[1].close).toHaveBeenCalledOnce();
  expect(dbs[0].close).not.toHaveBeenCalled();
  txs[0].oncomplete();
  await expect(first).resolves.toBe('first');
  expect(dbs[0].close).toHaveBeenCalledOnce();
});

it('closes the connection when a compiled read fails', async () => {
  const request = { error: new Error('read failed') };
  const db = { transaction: () => ({ objectStore: () => ({ get: () => request }) }), close: vi.fn() };
  const store = new CompiledAssetStore();
  store.open = async () => db;
  const outcome = expect(store.get('key')).rejects.toBe(request.error);
  await Promise.resolve();
  request.onerror();
  await outcome;
  expect(db.close).toHaveBeenCalledOnce();
});

it('keeps streamed bytes and decode limits separate from IndexedDB records', async () => {
  const open = vi.fn();
  const store = new CompiledAssetStore({ indexedDBImpl: { open }, maxDecodeBytes: 3 });
  store.registerSource('stream', { bytes: 3, async *read() { yield new Uint8Array([1]); yield new Uint8Array([2, 3]); } });
  store.registerSource('large', { bytes: 4, read: vi.fn() });
  expect(await store.get('stream')).toEqual({ bytes: new Uint8Array([1, 2, 3]), metadata: { contentAddressed: true } });
  await expect(store.get('large')).rejects.toMatchObject({ code: 'ASSET_DECODE_BUDGET' });
  expect(await store.delete('stream')).toBe(true);
  expect(open).not.toHaveBeenCalled();
});
