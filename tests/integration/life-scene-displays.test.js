import {afterEach,describe,expect,it,vi} from 'vitest';
import {Group,Mesh,MeshBasicMaterial,PlaneGeometry} from 'three';
import {createSceneDisplays} from '../../application/scene/SceneDisplays.js';

const image=()=>{
  const h=new Uint8Array(24),view=new DataView(h.buffer);
  [0x89504e47,0x0d0a1a0a,13,0x49484452,480,250].forEach((word,i)=>view.setUint32(i*4,word));
  return new Blob([h],{type:'image/png'});
};
const setup=()=>{
  const root=new Group(),mesh=new Mesh(new PlaneGeometry(),new MeshBasicMaterial());
  root.add(mesh);
  const context={fillRect:vi.fn(),fillText:vi.fn(),drawImage:vi.fn()},bitmap={width:480,height:250,close:vi.fn()};
  vi.stubGlobal('document',{createElement:()=>({getContext:()=>context})});
  vi.stubGlobal('createImageBitmap',async()=>bitmap);
  const world={environment:{root,displaySurfaces:Object.freeze({creation_studio_display:mesh})},rendering:{}};
  let closed=false;
  const displays=createSceneDisplays(world,()=>{if(closed)throw Error('SCENE_CLOSED');});
  return {world,mesh,displays,bitmap,context,close(){closed=true;displays.dispose();}};
};
afterEach(()=>vi.unstubAllGlobals());
describe('managed Life display lease',()=>{
  it('allows only an authored surface and restores material on scene close',async()=>{
    const f=setup(),original=f.mesh.material,capture=async()=>image(),opts={id:'creation_studio_display',width:480,height:250,capture};
    expect(()=>f.displays.attach({...opts,id:'other'})).toThrow('SCENE_DISPLAY_UNAVAILABLE');
    expect(()=>f.displays.attach({...opts,id:'__proto__'})).toThrow('SCENE_DISPLAY_UNAVAILABLE');
    expect(()=>f.displays.attach({...opts,width:3000})).toThrow('SCENE_DISPLAY_UNAVAILABLE');
    const h=f.displays.attach(opts);
    expect(()=>f.displays.attach(opts)).toThrow('SCENE_DISPLAY_ALREADY_ATTACHED');
    expect(await h.refresh()).toBe('published');expect(f.context.drawImage).toHaveBeenCalledOnce();
    expect(await h.clear()).toBe('no-signal');expect(h.status()).toBe('no-signal');
    f.close();expect(f.mesh.material).toBe(original);expect(()=>h.status()).toThrow();
  });
  it('does not display malformed image or a capture that finishes after revocation',async()=>{
    const f=setup();let resolve;
    const pending=new Promise(r=>{resolve=r;});
    let capture=()=>pending;
    const h=f.displays.attach({id:'creation_studio_display',width:480,height:250,capture:()=>capture()});
    const refresh=h.refresh();await h.clear();resolve(image());
    expect(await refresh).toBe('no-signal');expect(f.context.drawImage).not.toHaveBeenCalled();
    capture=async()=>new Blob(['wrong'],{type:'image/png'});
    expect(await h.refresh()).toBe('no-signal');
    f.close();
  });

  it('retires an old same-ID environment while its capture is pending, and leaves no headless display',async()=>{
    const f=setup(),oldMaterial=f.mesh.material;
    let resolve;
    const pending=new Promise(r=>{resolve=r;});
    const opts={id:'creation_studio_display',width:480,height:250,capture:()=>pending};
    const old=f.displays.attach(opts),late=old.refresh();
    const root=new Group(),mesh=new Mesh(new PlaneGeometry(),new MeshBasicMaterial()),original=mesh.material;
    root.add(mesh);f.world.environment={root,displaySurfaces:{creation_studio_display:mesh}};
    const next=f.displays.attach({...opts,capture:async()=>image()});
    expect(f.mesh.material).toBe(oldMaterial);
    expect(()=>old.status()).toThrow('SCENE_DISPLAY_CLOSED');
    expect(await next.refresh()).toBe('published');
    const frame=mesh.material.map;
    resolve(image());expect(await late).toBe('no-signal');expect(mesh.material.map).toBe(frame);
    f.world.rendering=null;
    expect(()=>f.displays.attach(opts)).toThrow('SCENE_DISPLAY_UNAVAILABLE');
    expect(mesh.material).toBe(original);
    f.close();
  });
});
