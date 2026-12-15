import { describe, expect, it } from 'vitest';
import { AuthoringWorldStore } from '../../apps/studio/persistence/AuthoringWorldStore.js';

describe('AuthoringWorldStore', () => {
  it('persists save/load/list/remove through the injected fallback store', async () => {
    const memory = new Map();
    let tick = 0;
    const now = () => `2026-09-18T00:00:0${tick++}.000Z`;
    const first = new AuthoringWorldStore({ indexedDBImpl:null, memory, now });

    const document = {
      format:'agentscape-world-authoring',
      version:1,
      root:{
        id:'root',
        components:{
          transform:{
            type:'Transform',
            properties:{
              position:[0,0,0],
              quaternion:[0,0,0,1],
              scale:[1,1,1]
            }
          }
        }
      }
    };

    const saved = await first.save({
      id:'garden',
      name:'Garden',
      document
    });

    expect(saved).toMatchObject({
      id:'garden',
      name:'Garden',
      createdAt:'2026-09-18T00:00:00.000Z',
      updatedAt:'2026-09-18T00:00:00.000Z'
    });

    document.root.name = 'mutated-after-save';

    const second = new AuthoringWorldStore({ indexedDBImpl:null, memory, now });
    const loaded = await second.load('garden');
    expect(loaded.document.root.name).toBeUndefined();

    await expect(second.save({id:'garden',document:loaded.document})).rejects.toMatchObject({code:'PROJECT_STORAGE_CONFLICT'});
    await second.save({
      expectedVersion:loaded.version,
      id:'garden',
      name:'Garden v2',
      document:loaded.document
    });

    const list = await second.list();
    expect(list).toEqual([{
      id:'garden',
      name:'Garden v2',version:2,
      createdAt:'2026-09-18T00:00:00.000Z',
      updatedAt:'2026-09-18T00:00:01.000Z'
    }]);
    expect(list[0]).not.toHaveProperty('document');

    const renamed = await second.rename('garden', 'Garden Renamed');
    expect(renamed).toMatchObject({
      id:'garden',
      name:'Garden Renamed',
      createdAt:'2026-09-18T00:00:00.000Z',
      updatedAt:'2026-09-18T00:00:02.000Z'
    });
    expect((await second.load('garden')).name).toBe('Garden Renamed');
    expect(await second.rename('missing', 'Missing')).toBeNull();
    await expect(second.rename('garden', '   ')).rejects.toThrow('requires name');

    await expect(second.remove('garden',1)).rejects.toMatchObject({code:'PROJECT_STORAGE_CONFLICT'});
    expect(await second.remove('garden',renamed.version)).toBe(true);
    expect(await second.load('garden')).toBeNull();
    expect(await second.remove('garden',renamed.version)).toBe(false);
    const [deleted]=await second.list({deleted:true});
    await second.restoreDeleted('garden',deleted.version);
    expect((await second.load('garden')).document).toEqual(loaded.document);
  });
});

it('keeps blocked browser storage distinct from an explicitly in-memory store', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const blocked = new DOMException('Access denied', 'SecurityError');
  try {
    Object.defineProperty(globalThis, 'indexedDB', { configurable:true, get() { throw blocked; } });
    const store = new AuthoringWorldStore();
    await expect(store.list()).rejects.toBe(blocked);
    await expect(store.save({ id:'draft', document:{} })).rejects.toBe(blocked);
    expect(store.memory.size).toBe(0);
    const volatile = new AuthoringWorldStore({ indexedDBImpl:null });
    await expect(volatile.save({ id:'draft', document:{} })).resolves.toMatchObject({version:1});
  } finally {
    if (previous) Object.defineProperty(globalThis, 'indexedDB', previous);
    else delete globalThis.indexedDB;
  }
});
