import {describe,it,expect,vi} from 'vitest';
import {Mesh,PlaneGeometry,MeshBasicMaterial,Texture,Scene} from 'three';
import {attach} from '../../sdk/typescript/src/core.js';
import {createDisplay,displayPlugin,displayStateCodec,screenPoint,elementSource,textureSource} from '../../sdk/extras/display.js';
import {openWorkspace} from '../../sdk/extras/workspace.js';
import {modalWorkspaceProvider} from '../../services/workspace-providers/modal.mjs';

const make=()=>new Mesh(new PlaneGeometry(),new MeshBasicMaterial());
const lease=()=>({texture:new Texture(),width:10,height:8,click:vi.fn(),dispose:vi.fn()});
const delayed=()=>Promise.withResolvers();
describe('optional display',()=>{
  it('maps canonical plane UVs without pixels beyond right/bottom edges',()=>{
    expect(screenPoint({x:0,y:1},3,7)).toEqual({x:0,y:0});
    expect(screenPoint({x:1,y:0},3,7)).toEqual({x:2,y:6});
    expect(()=>screenPoint({x:-.1,y:1},3,7)).toThrow();
  });
  it('switches only after success and releases each owned lease, not host material',async()=>{
    const mesh=make(), original=mesh.material,hostDispose=vi.spyOn(original,'dispose');
    const d=createDisplay(mesh),a=lease(),b=lease();
    expect(()=>createDisplay(mesh)).toThrow();
    await d.connect({open:()=>a});
    await expect(d.connect({open(){throw Error('network down');}})).rejects.toThrow('network down');
    expect(mesh.material.map).toBe(a.texture);await d.connect({open:()=>b});
    expect(a.dispose).toHaveBeenCalledTimes(1);d.setVisible(false);
    expect(await d.click({x:1,y:1})).toBe(false);d.setVisible(true);
    await d.click({x:.8,y:0});expect(b.click.mock.calls[0][0]).toEqual({x:8,y:7});
    d.dispose();d.dispose();expect(mesh.material).toBe(original);expect(b.dispose).toHaveBeenCalledTimes(1);
    expect(hostDispose).not.toHaveBeenCalled();
  });
  it('distinguishes a committed source switch from a failing previous cleanup',async()=>{
    const mesh=make(),original=mesh.material,d=createDisplay(mesh),old=lease(),next=lease();
    const problem=new Error('external cleanup failed');old.dispose.mockImplementationOnce(()=>{throw problem;});
    let oldSignal;
    await d.connect({open(signal){oldSignal=signal;return old;}});
    await expect(d.connect({open:()=>next})).rejects.toMatchObject({
      name:'DisplayCleanupError',code:'DISPLAY_PREVIOUS_SOURCE_CLEANUP_FAILED',committed:true,cause:problem,
    });
    expect(oldSignal.aborted).toBe(true);
    expect(old.dispose).toHaveBeenCalledOnce();expect(mesh.material.map).toBe(next.texture);
    expect(await d.click({x:.5,y:.5})).toBe(true);
    d.dispose();expect(mesh.material).toBe(original);expect(next.dispose).toHaveBeenCalledOnce();
  });
  it('restores host ownership and permits a new display even if unmount cleanup fails',async()=>{
    const mesh=make(),original=mesh.material,d=createDisplay(mesh),a=lease();
    a.dispose.mockImplementationOnce(()=>{throw Error('unmount failed');});
    await d.connect({open:()=>a});const owned=vi.spyOn(mesh.material,'dispose');
    expect(()=>d.dispose()).toThrow('unmount failed');expect(mesh.material).toBe(original);
    expect(owned).toHaveBeenCalledOnce();d.dispose();expect(a.dispose).toHaveBeenCalledOnce();
    createDisplay(mesh).dispose();expect(mesh.material).toBe(original);
  });
  it('drops a stale asynchronous frame, even after uninstall or a newer connection',async()=>{
    const d=createDisplay(make()), waiter=delayed(),a=lease(),b=lease();
    let signal;const p=d.connect({open(s){signal=s;return waiter.promise;}});
    await d.connect({open:()=>b});expect(signal.aborted).toBe(true);
    waiter.resolve(a);await expect(p).rejects.toThrow();expect(a.dispose).toHaveBeenCalledOnce();
    const later=delayed(),c=lease(),q=d.connect({open:()=>later.promise});d.dispose();later.resolve(c);
    await expect(q).rejects.toThrow();expect(c.dispose).toHaveBeenCalledOnce();
  });
  it('rolls back failed plugin installation; does not overwrite later host replacement',()=>{
    const world=attach(new Scene()),mesh=make(),original=mesh.material;
    expect(()=>world.use(displayPlugin,mount=>{mount(mesh);throw Error('fail');})).toThrow('fail');
    expect(mesh.material).toBe(original);
    const undo=world.use(displayPlugin,mount=>{mount(mesh);});const replaced=mesh.material=new MeshBasicMaterial();
    undo();world.dispose();expect(mesh.material).toBe(replaced);
  });
  it('borrows element sources and cancels only the installed video refresh callback',async()=>{
    const d=createDisplay(make()),image={width:4,height:4},canvas={width:2,height:2};
    const video={requestVideoFrameCallback:vi.fn(()=>7),cancelVideoFrameCallback:vi.fn(),pause:vi.fn()};
    await d.connect(elementSource('image',image));await d.connect(elementSource('video',video));
    expect(video.requestVideoFrameCallback).toHaveBeenCalledOnce();
    await d.connect(elementSource('canvas',canvas));await d.refresh();
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(7);expect(video.pause).not.toHaveBeenCalled();
    expect(await d.click({x:0,y:0})).toBe(false);d.dispose();
  });
  it('borrows render-target textures without taking ownership or changing sampler settings',async()=>{
    const mesh=make(), display=createDisplay(mesh), cameraFrame=new Texture();
    const dispose=vi.spyOn(cameraFrame,'dispose'), version=cameraFrame.version;
    await display.connect(textureSource(cameraFrame)); expect(mesh.material.map).toBe(cameraFrame);
    await display.refresh();expect(cameraFrame.version).toBe(version);display.dispose();expect(dispose).not.toHaveBeenCalled();
  });
  it('persists an allowlisted v1 preference only',()=>{
    expect(displayStateCodec.parse({visible:false})).toEqual({visible:false});
    expect(()=>displayStateCodec.parse({visible:true,session:'do-not-persist'})).toThrow();
  });
});

function mockModal(){
  let i=0;const frames=new Map(), transport={
    createScreen:vi.fn(async()=>{const id=String(++i);frames.set(id,'off');return id;}),
    readFrame:vi.fn(async id=>new Blob([frames.get(id)],{type:'image/png'})),
    click:vi.fn(async id=>frames.set(id,'on')),closeScreen:vi.fn(async id=>frames.delete(id)),
  };return {transport,provider:modalWorkspaceProvider(transport)};
}
describe('workspace leases (offline Modal transport only)',()=>{
  it('isolates session handles and read/input grants, does not forward invalid inputs',async()=>{
    const {provider,transport}=mockModal(),a=await openWorkspace(provider,{input:true}),b=await openWorkspace(provider);
    await expect(b.click({x:0,y:0})).rejects.toThrow('permission');await expect(a.click({x:-1,y:0})).rejects.toThrow('outside');
    await a.click({x:4,y:2}); expect(await (await a.capture()).text()).toBe('on');
    expect(await (await b.capture()).text()).toBe('off');expect(transport.click).toHaveBeenCalledTimes(1);
    await a.close();await a.close();expect(transport.closeScreen).toHaveBeenCalledTimes(1);
    await expect(a.capture()).rejects.toThrow();await b.close();
  });
  it('cleans up an open that completed after abort, and ignores an in-flight frame after close',async()=>{
    const {provider,transport}=mockModal(),open=delayed(),ctl=new AbortController();
    transport.createScreen.mockImplementationOnce(()=>open.promise);
    const attempt=openWorkspace(provider,{signal:ctl.signal});ctl.abort();open.resolve('late');
    await expect(attempt).rejects.toThrow();expect(transport.closeScreen).toHaveBeenCalledWith('late');
    const d=await openWorkspace(provider),f=delayed();transport.readFrame.mockImplementationOnce(()=>f.promise);
    const reading=d.capture();await d.close();f.resolve(new Blob(['png'],{type:'image/png'}));
    await expect(reading).rejects.toThrow();
  });
  it('propagates transport failure and rejects invalid frames or oversized viewport',async()=>{
    const {provider,transport}=mockModal();await expect(openWorkspace(provider,{width:5000})).rejects.toThrow();
    const d=await openWorkspace(provider);transport.readFrame.mockRejectedValueOnce(Error('offline'));
    await expect(d.capture()).rejects.toThrow('offline');
    transport.readFrame.mockResolvedValueOnce(new Blob(['Hi'],{type:'text/plain'}));await expect(d.capture()).rejects.toThrow('PNG');
    await d.close();
  });
});
