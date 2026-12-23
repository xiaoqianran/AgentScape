import { readFile } from 'node:fs/promises';
import { test, expect } from './fixtures.js';

test('reads, updates and deletes pre-existing out-of-line-key v1 asset records in Chromium', async ({ page }) => {
  const modules = ['AssetRecordStore', 'AssetManifestStore', 'LocalAssetLibraryStore', 'CompiledAssetStore'];
  for (const name of modules) {
    const body = await readFile(new URL('../../modules/asset/persistence/' + name + '.js', import.meta.url), 'utf8');
    await page.route('**/__asset-v1/' + name + '.js', route => route.fulfill({ contentType: 'text/javascript', body }));
  }
  await page.route('**/__asset-v1/', route => route.fulfill({ contentType: 'text/html', body: '<title>v1 asset records</title>' }));
  await page.goto('/__asset-v1/');
  const result = await page.evaluate(async () => {
    async function seed(database, table, record) {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(database, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(table);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(table, 'readwrite');
          tx.objectStore(table).add(record, 'old-key');
          tx.oncomplete = resolve;
          tx.onerror = tx.onabort = () => reject(tx.error);
        });
      } finally { db.close(); }
    }
    await seed('agentscape-asset-manifests', 'manifests', { id: 'old-key', note: 'existing' });
    await seed('agentscape-asset-library', 'entries', { assetId: 'old-key', note: 'existing' });
    await seed('agentscape-assets', 'compiled-glb', { bytes: new Uint8Array([1, 2]), metadata: {}, savedAt: '2026-01-01' });
    const manifest = new (await import('./AssetManifestStore.js')).AssetManifestStore();
    const library = new (await import('./LocalAssetLibraryStore.js')).LocalAssetLibraryStore();
    const compiled = new (await import('./CompiledAssetStore.js')).CompiledAssetStore();
    const read = async () => [(await manifest.list())[0]?.note ?? null, (await library.get('old-key'))?.note ?? null,
      Array.from((await compiled.get('old-key'))?.bytes ?? [])];
    const before = await read();
    await manifest.put({ id: 'old-key', note: 'updated' });
    await library.put({ assetId: 'old-key', note: 'updated' });
    await compiled.put('old-key', new Uint8Array([7, 8]));
    const updated = await read();
    const deleted = await Promise.all([manifest, library, compiled].map(store => store.delete('old-key')));
    return { before, updated, deleted, after: await read() };
  });
  expect(result).toEqual({ before: ['existing', 'existing', [1, 2]], updated: ['updated', 'updated', [7, 8]],
    deleted: [true, true, true], after: [null, null, []] });
});
