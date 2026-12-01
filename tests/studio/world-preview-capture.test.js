import {describe,it,expect,vi} from 'vitest';
import {CodeWorldPreviewCapture} from '../../apps/studio/code-project/CodeWorldPreviewCapture.js';
import {canReplaceWorldPreview,WorldPreviewStore} from '../../apps/studio/persistence/WorldPreviewStore.js';
const id='world_'+ '1'.repeat(32);
const image={blob:new Blob(['image'],{type:'image/webp'}),width:1280,height:720};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
describe('code world preview ownership',()=>{
  it('writes a successful frame bound to the persisted version',async()=>{
    const store={put:vi.fn(async()=>true)};
    const service=new CodeWorldPreviewCapture({store,capture:async()=>image,now:()=>5});
    const options={session:{},id,version:3,isCurrent:()=>true,readVersion:async()=>3};
    expect(await service.schedule(options)).toBe(true);
    expect(store.put).toHaveBeenCalledWith({id,version:3,capturedAt:5,...image},{isCurrent:expect.any(Function)});
  });
  it('cancels an older capture and never overwrites a switched world',async()=>{
    const first=deferred(),store={put:vi.fn(async()=>true)};
    const service=new CodeWorldPreviewCapture({store,capture:vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(image)});
    const options={session:{},id,version:2,isCurrent:()=>true,readVersion:async()=>2};
    const pending=service.schedule(options);
    expect(await service.schedule({...options,id:'world_'+ '2'.repeat(32)})).toBe(true);
    first.resolve(image);
    expect(await pending).toBe(false);
    expect(store.put).toHaveBeenCalledTimes(1);
  });
  it('does not publish an outdated save or overwrite on failed render',async()=>{
    const store={put:vi.fn()};
    const service=new CodeWorldPreviewCapture({store,capture:async()=>image});
    const options={session:{},id,version:2,isCurrent:()=>true,readVersion:async()=>3};
    expect(await service.schedule(options)).toBe(false);
    service.capture=async()=>{throw Error('render failed');};
    expect(await service.schedule({...options,readVersion:async()=>2})).toBe(false);
    expect(store.put).not.toHaveBeenCalled();
  });
  it('rejects older versions even if their encoding finishes later',()=>{
    expect(canReplaceWorldPreview({version:3,capturedAt:5},{version:2,capturedAt:99})).toBe(false);
    expect(canReplaceWorldPreview({version:3,capturedAt:5},{version:3,capturedAt:4})).toBe(false);
    expect(canReplaceWorldPreview({version:3,capturedAt:5},{version:4,capturedAt:1})).toBe(true);
  });
  it('does not require storage support and rejects invalid preview data',async()=>{
    const store=new WorldPreviewStore({indexedDBImpl:null});
    expect(await store.get(id)).toBeNull();
    expect(await store.put({id,version:1,capturedAt:5,...image})).toBe(false);
    await expect(store.put({id,version:1,capturedAt:5,...image,width:4096})).rejects.toThrow('WORLD_PREVIEW_INVALID');
  });
});
