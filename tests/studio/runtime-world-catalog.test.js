import { describe,it,expect,vi } from 'vitest';
import { PUBLISHED_CODE_WORLDS,loadPublishedCodeWorlds,resolvePublishedCodeWorld } from '../../apps/studio/code-project/PublishedCodeWorlds.js';
import { openPublishedCodeWorld } from '../../apps/studio/code-project/openPublishedCodeWorld.js';

const response=rows=>({ok:true,status:200,json:async()=>rows});
const local={...PUBLISHED_CODE_WORLDS[0],local:true};
describe('runtime world catalogue client',()=>{
  it('uses the live catalogue even when it is empty',async()=>{
    expect(await loadPublishedCodeWorlds({fetchCatalog:async()=>response([])})).toEqual([]);
    expect(await resolvePublishedCodeWorld(local.slug,{fetchCatalog:async()=>response([local])})).toMatchObject(local);
  });
  it('preserves the static fallback when the dynamic endpoint is not available',async()=>{
    expect(await loadPublishedCodeWorlds({fetchCatalog:async()=>({status:404,ok:false})})).toBe(PUBLISHED_CODE_WORLDS);
    expect(await loadPublishedCodeWorlds({fetchCatalog:async()=>{throw new Error('offline');}})).toBe(PUBLISHED_CODE_WORLDS);
  });
  it('rejects mismatched same-origin project routes',async()=>{
    await expect(loadPublishedCodeWorlds({fetchCatalog:async()=>response([{...local,projectUrl:'https://example.org/world.json'}])})).rejects.toThrow('WORLD_CATALOG_INVALID');
  });
  it('requires explicit execution for a world from the local runtime directory',async()=>{
    const controller={store:{load:async()=>null},write:vi.fn(async()=>{})};
    const project={id:local.id};
    await openPublishedCodeWorld(controller,local,{fetchProject:async()=>response(project),parse:async value=>value});
    expect(controller.write).toHaveBeenCalledWith({create:true,project,requiresExplicitRun:true});
  });
  it('opens the existing local draft without downloading or silently replacing it',async()=>{
    const controller={store:{load:async()=>({id:local.id})},load:vi.fn(async()=>{}),write:vi.fn(async()=>{})};
    const fetchProject=vi.fn();
    expect(await openPublishedCodeWorld(controller,local,{fetchProject})).toEqual({source:'local'});
    expect(controller.load).toHaveBeenCalledWith(local.id);
    expect(controller.write).not.toHaveBeenCalled();
    expect(fetchProject).not.toHaveBeenCalled();
  });
  it('does not hide a live catalogue server error behind a stale static list',async()=>{
    await expect(loadPublishedCodeWorlds({fetchCatalog:async()=>({status:500,ok:false})})).rejects.toThrow('WORLD_CATALOG_UNAVAILABLE');
  });
  it('reports malformed and duplicate catalogue metadata consistently',async()=>{
    for(const rows of [[{...local,previewUrl:12}],[local,local],[{...local,slug:42}]]){
      await expect(loadPublishedCodeWorlds({fetchCatalog:async()=>response(rows)})).rejects.toThrow('WORLD_CATALOG_INVALID');
    }
  });
  it('does not turn an explicitly aborted catalogue request into a stale fallback',async()=>{
    const controller=new AbortController();
    controller.abort();
    await expect(loadPublishedCodeWorlds({signal:controller.signal,fetchCatalog:async()=>{throw controller.signal.reason;}}))
      .rejects.toMatchObject({name:'AbortError'});
  });
});

it('expires a stalled catalogue response body and aborts the underlying request', async () => {
  vi.useFakeTimers();
  try {
    let request;
    const pending = loadPublishedCodeWorlds({fetchCatalog: async (_, {signal}) => {
      request = signal;
      return { ok:true, status:200, json:() => new Promise(() => {}) };
    }});
    const check = expect(pending).rejects.toMatchObject({code:'WORLD_CATALOG_TIMEOUT'});
    await vi.advanceTimersByTimeAsync(8000);
    await check;
    expect(request.aborted).toBe(true);
  } finally { vi.useRealTimers(); }
});
