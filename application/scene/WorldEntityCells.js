import { checkCancelled, worldStorageError } from './WorldStorage.js';

function cellKey(entity, size) {
  const position = entity?.transform?.position;
  const x = Math.floor(position?.[0] / size), z = Math.floor(position?.[2] / size);
  if (![x,z].every(Number.isSafeInteger)) throw worldStorageError('WORLD_CELL_INVALID');
  return `${x},${z}`;
}

export async function writeEntityCells(storage, entities, size, signal) {
  if (!Number.isFinite(size) || size <= 0) throw worldStorageError('WORLD_CELL_INVALID');
  const cells = new Map();
  for await (const entity of entities) {
    checkCancelled(signal);
    const key = cellKey(entity, size);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(entity);
  }
  async function* index() {
    for (const [key, records] of cells) {
      const resource = await storage.writePages('entities', records, { signal });
      yield { key, resource };
    }
  }
  const pages = await storage.writePages('entity-index', index(), { signal });
  return storage.putNode('entity-cells', { size, pages }, pages ? [pages] : [], { signal });
}

// Selective reads return serialized records only. Full restore still validates
// cross-cell references and global ordinals before mutating the live scene.
export async function* entityPages(storage, ref, { signal, keys, activeCells } = {}) {
  if (ref?.kind !== 'entity-cells') {
    if (keys || activeCells) throw worldStorageError('WORLD_NOT_PARTITIONED');
    yield* storage.pages(ref, 'entities', { signal });
    return;
  }
  const { data, refs } = await storage.node(ref, { signal });
  const { size, pages } = data ?? {};
  if (!Number.isFinite(size) || size <= 0 || JSON.stringify(refs) !== JSON.stringify(pages ? [pages] : []))
    throw worldStorageError('WORLD_CELL_INVALID');
  const seen = new Set();
  for await (const index of storage.pages(pages, 'entity-index', { signal })) {
    for (const { key, resource } of index) {
      if (typeof key !== 'string' || seen.has(key) || resource?.kind !== 'entities')
        throw worldStorageError('WORLD_CELL_INVALID');
      seen.add(key);
      if (keys && !keys.has(key)) continue;
      for await (const page of storage.pages(resource, 'entities', { signal })) {
        if (page.some(entity => cellKey(entity, size) !== key)) throw worldStorageError('WORLD_CELL_INVALID');
        if (activeCells && !activeCells.has(key))
          for (const entity of page) entity.active = false;
        yield page;
      }
    }
  }
}
