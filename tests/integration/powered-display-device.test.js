import {describe,it,expect,vi} from 'vitest';
import {Mesh,PlaneGeometry,MeshBasicMaterial,Texture,Scene} from 'three';
import {attach} from '../../sdk/typescript/src/core.js';
import {createDisplayDevice,poweredDisplayPlugin,createDisplay} from '../../sdk/extras/display.js';

const mesh=()=>new Mesh(new PlaneGeometry(),new MeshBasicMaterial());
const lease=()=>({texture:new Texture(),click:vi.fn(),refresh:vi.fn(),dispose:vi.fn()});
const source=value=>({open:vi.fn(()=>value)});
const deferred=()=>Promise.withResolvers();

describe('passive powered display device',()=>{
  it('isolates two displays, verifies actual materials, refuses unapproved input and keeps prior signal on a failed switch',async()=>{
    const tv=mesh(),board=mesh(),tvOriginal=tv.material,boardOriginal=board.material,one=lease(),two=lease(),three=lease(),privateLease=lease();
    const privateSource=source(privateLease),failed={open:()=>{throw Error('source unavailable');}},map=new Map([
      ['local',source(one)],['published',source(two)],['private',privateSource],['failed',failed]
    ]);
    const a=createDisplayDevice(tv,{sources:map,authorize:id=>id!=='private',initial:{visible:true}});
    const b=createDisplayDevice(board,{sources:new Map([['weather',source(three)]]),authorize:()=>true,initial:{visible:true}});
    try{
      expect(a.click).toBeUndefined();
      expect(await a.switchSource('local')).toEqual({visible:true,sourceId:'local',textureReady:true});
      await b.switchSource('weather');expect(board.material.map).toBe(three.texture);
      const registered=map.get('published');
      registered.open=vi.fn(()=>privateLease);map.set('published',privateSource);
      await a.switchSource('published');expect(tv.material.map).toBe(two.texture);expect(registered.open).not.toHaveBeenCalled();expect(one.dispose).toHaveBeenCalledOnce();
      await expect(a.switchSource('failed')).rejects.toThrow('source unavailable');expect(tv.material.map).toBe(two.texture);
      await expect(a.switchSource('private')).rejects.toThrow('FORBIDDEN');expect(privateSource.open).not.toHaveBeenCalled();
      expect(a.setPower(false)).toEqual({visible:false,sourceId:null,textureReady:false});
      expect(tv.material.visible).toBe(false);expect(tv.material.map).toBeNull();expect(two.dispose).toHaveBeenCalledOnce();
      expect(board.material.map).toBe(three.texture);expect(board.material.visible).toBe(true);
      const opens=privateSource.open.mock.calls.length;await a.refresh();a.setPower(true);
      expect(privateSource.open).toHaveBeenCalledTimes(opens);expect(a.read().textureReady).toBe(false);
      expect(two.click).not.toHaveBeenCalled();expect(privateLease.click).not.toHaveBeenCalled();
    }finally{a.dispose();b.dispose();}
    expect(tv.material).toBe(tvOriginal);expect(board.material).toBe(boardOriginal);expect(three.dispose).toHaveBeenCalledOnce();
  });
  it.each(['off','revoke','grant','dispose','replace'])('drops a pending frame on %s without retargeting or reviving old leases',async(mode)=>{
    const panel=mesh(),original=panel.material,first=lease(),late=lease(),wait=deferred();let signal,granted=true,current=true;
    const device=createDisplayDevice(panel,{sources:new Map([
      ['local',source(first)],['publication',{open(s){signal=s;return wait.promise;}}]
    ]),authorize:id=>id==='local'||granted,isCurrent:()=>current,initial:{visible:true}});
    await device.switchSource('local');
    const attempt=device.switchSource('publication');
    if(mode==='off')device.setPower(false);
    if(mode==='revoke')device.revoke('publication');
    if(mode==='grant'){granted=false;device.read();}
    if(mode==='dispose')device.dispose();
    if(mode==='replace'){current=false;expect(()=>device.read()).toThrow('STALE');}
    expect(signal.aborted).toBe(true);wait.resolve(late);await expect(attempt).rejects.toThrow();
    expect(late.dispose).toHaveBeenCalledOnce();expect(first.dispose).toHaveBeenCalledOnce();
    if(mode==='revoke'){expect(panel.material.map).toBeNull();await expect(device.switchSource('publication')).rejects.toThrow('FORBIDDEN');}
    device.dispose();expect(panel.material).toBe(original);
  });
  it('does not let an outgoing refresh clear the next source selection',async()=>{
    const panel=mesh(),first=lease(),second=lease(),wait=deferred();
    const device=createDisplayDevice(panel,{sources:new Map([
      ['a',source(first)],['b',{open:()=>wait.promise}]
    ]),authorize:()=>true,initial:{visible:true}});
    try{
      await device.switchSource('a');const swapping=device.switchSource('b');
      expect((await device.refresh()).sourceId).toBe('a');expect(first.refresh).not.toHaveBeenCalled();
      wait.resolve(second);expect((await swapping).sourceId).toBe('b');expect(panel.material.map).toBe(second.texture);
    }finally{device.dispose();}
  });
  it('revokes active refresh and reports actual committed texture even when an old lease cleanup throws',async()=>{
    const panel=mesh(),a=lease(),b=lease(),wait=deferred();let signal;
    a.dispose.mockImplementationOnce(()=>{throw Error('cleanup failed');});
    b.refresh.mockImplementation(s=>{signal=s;return wait.promise;});
    const device=createDisplayDevice(panel,{sources:new Map([['a',source(a)],['b',source(b)]]),authorize:()=>true,initial:{visible:true}});
    try{
      await device.switchSource('a');
      await expect(device.switchSource('b')).rejects.toMatchObject({committed:true});
      expect(device.read().sourceId).toBe('b');expect(panel.material.map).toBe(b.texture);
      const refresh=device.refresh();device.revoke('b');expect(signal.aborted).toBe(true);
      wait.resolve();await expect(refresh).rejects.toThrow();expect(panel.material.map).toBeNull();
      expect(b.dispose).toHaveBeenCalledOnce();
    }finally{device.dispose();}
  });
  it('retires exact Core registrations; a stale control cannot call a new action on the same mesh and ID',async()=>{
    const scene=new Scene(),world=attach(scene),panel=mesh(),controls=new Map(),a=lease(),original=panel.material;scene.add(panel);
    const options={devices:[{id:'tv',mesh:panel,sources:new Map([['local',source(a)]]),authorize:()=>true,initial:{visible:true}}],controls};
    const release=world.use(poweredDisplayPlugin,options),stale=controls.get('tv');
    await stale.switchSource('local');world.unregister('tv');
    const newPower=vi.fn(),remove=world.register(panel,{id:'tv',actions:{setPower:newPower}});
    expect(controls.size).toBe(0);await expect(stale.setPower(true)).rejects.toThrow();expect(newPower).not.toHaveBeenCalled();
    expect(panel.material).toBe(original);expect(a.dispose).toHaveBeenCalledOnce();
    remove();release();world.dispose();
  });
  it('retires the original texture before an earlier observer can re-register the exact same id and mesh',async()=>{
    const scene=new Scene(),world=attach(scene),panel=mesh(),controls=new Map(),a=lease(),old=panel.material;
    const newPower=vi.fn();let replacement,observedMaterial,registrationState;
    scene.add(panel);
    world.subscribe(e=>{
      if(e.id!=='tv')return;
      if(e.type==='entity.registered')registrationState=world.inspect('tv')?.state;
      if(e.type==='entity.unregistered'&&!replacement){
        observedMaterial=panel.material;
        replacement=world.register(panel,{id:'tv',actions:{setPower:newPower}});
      }
    });
    const off=world.use(poweredDisplayPlugin,{devices:[{id:'tv',mesh:panel,sources:new Map([['local',source(a)]]),authorize:()=>true,initial:{visible:true}}],controls});
    const stale=controls.get('tv');
    expect(registrationState).toEqual({visible:true,sourceId:null,textureReady:false});
    await stale.switchSource('local');
    expect(world.unregister('tv')).toBe(true);
    expect(observedMaterial).toBe(old);expect(panel.material).toBe(old);expect(a.dispose).toHaveBeenCalledOnce();
    expect(controls.size).toBe(0);await expect(stale.setPower(true)).rejects.toThrow();expect(newPower).not.toHaveBeenCalled();
    expect(replacement.isCurrent()).toBe(true);off();expect(replacement.isCurrent()).toBe(true);
    replacement();world.dispose();
  });
  it('does not publish a display control invalidated during its own registration callback',()=>{
    const scene=new Scene(),world=attach(scene),panel=mesh(),old=panel.material,controls=new Map(),a=lease();
    scene.add(panel);let once=false,replacement;
    world.subscribe(e=>{
      if(e.type==='entity.registered'&&e.id==='tv'&&!once){
        once=true;world.unregister('tv');replacement=world.register(panel,{id:'tv',actions:{setPower:()=>42}});
      }
    });
    expect(()=>world.use(poweredDisplayPlugin,{devices:[{id:'tv',mesh:panel,sources:new Map([['local',source(a)]]),authorize:()=>true}],controls})).toThrow();
    expect(controls.size).toBe(0);expect(panel.material).toBe(old);expect(replacement.isCurrent()).toBe(true);
    expect(world.hasCapability('display.device')).toBe(false);replacement();world.dispose();
  });
  it('fails closed with an older Core registration contract',()=>{
    const scene=new Scene(),world=attach(scene),panel=mesh(),old=panel.material,controls=new Map(),a=lease();scene.add(panel);
    const register=world.register;
    world.register=(object,{onUnregister,...definition})=>{
      const release=register(object,definition);return ()=>release();
    };
    expect(()=>world.use(poweredDisplayPlugin,{devices:[{id:'tv',mesh:panel,sources:new Map([['local',source(a)]]),authorize:()=>true}],controls})).toThrow('DISPLAY_CORE_LIFETIME_REQUIRED');
    expect(world.list()).toEqual([]);expect(panel.material).toBe(old);expect(controls.size).toBe(0);
    expect(world.hasCapability('display.device')).toBe(false);world.dispose();
  });
  it('detaches low-level texture and aborts pending connection on disconnect without releasing host material',async()=>{
    const panel=mesh(),original=panel.material,a=lease(),late=lease(),wait=deferred();
    const display=createDisplay(panel);await display.connect(source(a));
    const operation=display.connect({open:()=>wait.promise});display.disconnect();
    expect(panel.material.map).toBeNull();expect(a.dispose).toHaveBeenCalledOnce();wait.resolve(late);
    await expect(operation).rejects.toThrow();expect(late.dispose).toHaveBeenCalledOnce();
    display.dispose();expect(panel.material).toBe(original);
  });
});
