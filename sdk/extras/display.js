import { CanvasTexture, MeshBasicMaterial, SRGBColorSpace, Texture, VideoTexture } from 'three';

// UVs are raw plane UVs; input is in content pixels, origin at top left.
export function screenPoint({ x, y }, width, height) {
  if (![x, y].every(n => Number.isFinite(n) && n >= 0 && n <= 1) ||
      ![width, height].every(n => Number.isSafeInteger(n) && n > 0))
    throw new RangeError('Invalid screen coordinates or dimensions');
  return { x: Math.min(width - 1, Math.floor(x * width)),
    y: Math.min(height - 1, Math.floor((1 - y) * height)) };
}

// The source lends the DOM element; it never transfers its ownership.
export function elementSource(kind, element) {
  const TextureType = { image: Texture, canvas: CanvasTexture, video: VideoTexture }[kind];
  if (!['image', 'canvas', 'video'].includes(kind) || !element) throw new TypeError('Invalid screen element');
  return { open() {
    const texture = new TextureType(element);
    texture.colorSpace = SRGBColorSpace;
    texture.needsUpdate = true;
    return { texture, refresh() { texture.needsUpdate = true; }, dispose() { texture.dispose(); } };
  } };
}

// Camera/render-target or host-managed stream texture: the renderer, update loop and
// texture always belong to the host. This lease never clones, mutates or disposes them.
export function textureSource(texture) {
  if (!texture?.isTexture) throw new TypeError('Expected Three.js texture');
  return { open() { return {texture, dispose() {}}; } };
}

// An installed source is still active when disposing the *previous* lease fails.
export class DisplayCleanupError extends Error {
  constructor(cause) {
    super('Display source switched, but previous source cleanup failed', {cause});
    this.name = 'DisplayCleanupError';
    this.code = 'DISPLAY_PREVIOUS_SOURCE_CLEANUP_FAILED';
    this.committed = true;
  }
}

// One display per mesh. A fresh source lease for each connect owns its texture.
// Asynchronous open/refresh implementations must honor signal after awaits.
const leased = new WeakSet();
export function createDisplay(mesh) {
  if (!mesh?.isMesh || !mesh.geometry?.getAttribute('uv') || Array.isArray(mesh.material))
    throw new TypeError('Display requires one UV-mapped mesh with one material');
  if (leased.has(mesh)) throw new Error('Mesh already has a display');
  const original = mesh.material, material = new MeshBasicMaterial({ toneMapped: false });
  material.side = original.side;
  leased.add(mesh);
  mesh.material = material;
  let closed = false, active, pending;
  const release = entry => { if (entry) { entry.controller.abort(); entry.lease?.dispose(); } };
  function check() { if (closed) throw new Error('Display closed'); }
  return {
    async connect(source) {
      check();
      if (typeof source?.open !== 'function') throw new TypeError('ScreenSource.open required');
      pending?.abort();
      const controller = pending = new AbortController();
      let lease;
      try {
        lease = await source.open(controller.signal);
        controller.signal.throwIfAborted();
        if (!lease?.texture?.isTexture || typeof lease.dispose !== 'function') throw new TypeError('Invalid screen lease');
      } catch (e) { controller.abort(); lease?.dispose?.(); throw e; }
      finally { if (pending === controller) pending = null; }
      const previous = active;
      active = { controller, lease };
      material.map = lease.texture; material.needsUpdate = true;
      try { release(previous); } catch (error) { throw new DisplayCleanupError(error); }
    },
    disconnect() {
      check(); pending?.abort(); pending = null;
      const previous = active; active = null;
      material.map = null; material.needsUpdate = true;
      release(previous);
    },
    async refresh() { check(); await active?.lease.refresh?.(active.controller.signal); },
    async click(uv) {
      check(); const entry = active;
      if (!entry?.lease.click || mesh.material !== material || !material.visible) return false;
      // Match Three's visibility through the parent chain, not only the surface.
      for (let object = mesh; object; object = object.parent) if (!object.visible) return false;
      const { width, height } = entry.lease;
      await entry.lease.click(screenPoint(uv, width, height), entry.controller.signal);
      entry.controller.signal.throwIfAborted();
      return true;
    },
    setVisible(visible) { check(); if (typeof visible !== 'boolean') throw new TypeError('Expected boolean'); material.visible = visible; },
    dispose() {
      if (closed) return;
      closed = true; pending?.abort();
      if (mesh.material === material) mesh.material = original;
      leased.delete(mesh); material.map = null;
      try { release(active); } finally { material.dispose(); }
    },
  };
}

export const displayPlugin = {
  manifest: { id: 'agentscape.display', version: '1.0.0', apiVersion: 1,
    requires: { core: '^1.0.0' }, provides: ['display.surface', 'display.input'] },
  install(_world, setup, scope) {
    return setup(mesh => {
      const display = createDisplay(mesh);
      try { scope.defer(() => display.dispose()); } catch (err) { display.dispose(); throw err; }
      return display;
    });
  },
};

// Stores only a display preference, not URLs, browser handles, credentials or pixels.
export const displayStateCodec = { id: 'agentscape.display', version: 1, parse(state) {
  if (state === null || typeof state !== 'object' || Object.keys(state).length !== 1 ||
      !Object.hasOwn(state, 'visible') || typeof state.visible !== 'boolean') throw new TypeError('Invalid display preference');
  return { visible: state.visible };
} };


const deviceError = code => Object.assign(new Error(code), {code});
const sourceKey = value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value);

// An optional, passive device bound to one live mesh. This is a trusted local
// host API, NOT a workspace input grant or a remote action authorization service.
export function createDisplayDevice(mesh, {sources, authorize, isCurrent = () => true, initial = {visible:false}} = {}) {
  if (!(sources instanceof Map) || sources.size < 1 || sources.size > 32 ||
    [...sources].some(([id,source])=>!sourceKey(id)||typeof source?.open!=='function') ||
    typeof authorize!=='function'||typeof isCurrent!=='function') throw deviceError('DISPLAY_DEVICE_CONFIG');
  // The exact registered open function is captured, so replacing a Map entry
  // or rebinding its open property cannot silently retarget an old grant.
  const catalog = new Map([...sources].map(([id,source])=>[id,source.open.bind(source)])), revoked = new Set();
  const preference = displayStateCodec.parse(initial);
  const display = createDisplay(mesh), material = mesh.material;
  let closed=false, generation=0, pendingId=null, activeId=null, activeTexture=null;
  const currentIdentity=()=>{try{return isCurrent()===true&&mesh.material===material;}catch{return false;}};
  const permitted = id => {try{return catalog.has(id)&&!revoked.has(id)&&authorize(id)===true;}catch{return false;}};
  const clear = () => {
    generation++; pendingId=null; activeId=null; activeTexture=null;
    display.disconnect();
  };
  const dispose = () => {
    if(closed)return;closed=true;generation++;pendingId=activeId=activeTexture=null;
    display.dispose();
  };
  function live() {
    if(closed)throw deviceError('DISPLAY_DEVICE_CLOSED');
    if(!currentIdentity()){dispose();throw deviceError('DISPLAY_DEVICE_STALE');}
    if((activeId&&!permitted(activeId))||(pendingId&&!permitted(pendingId)))clear();
  }
  function read() {
    live();
    const ready=material.visible===true&&activeTexture!==null&&material.map===activeTexture;
    return {visible:material.visible===true,sourceId:ready?activeId:null,textureReady:ready};
  }
  function setPower(on) {
    if(typeof on!=='boolean')throw new TypeError('Expected boolean power');
    live();
    display.setVisible(on);
    // Powering on never reopens a previously selected source. The host must
    // explicitly select an authorized source again.
    if(!on)clear();
    return read();
  }
  async function switchSource(id) {
    live();
    if(!material.visible)throw deviceError('DISPLAY_DEVICE_OFF');
    if(!sourceKey(id)||!permitted(id))throw deviceError('DISPLAY_SOURCE_FORBIDDEN');
    const epoch=++generation;pendingId=id;
    let texture=null;
    const current=signal=>{
      signal?.throwIfAborted();
      if(closed||epoch!==generation||!currentIdentity()||!material.visible||!permitted(id))
        throw deviceError('DISPLAY_SOURCE_STALE');
    };
    const open=catalog.get(id);
    // Explicitly allow only passive texture/refresh/disposal. Do not forward
    // click, dimensions, private controls, or the source's original handle.
    const passive={async open(signal){
      current(signal);
      const lease=await open(signal);
      try{
        current(signal);
        if(!lease?.texture?.isTexture||typeof lease.dispose!=='function')throw new TypeError('Invalid screen lease');
        texture=lease.texture;
        return {texture,dispose:()=>lease.dispose(),
          ...(typeof lease.refresh==='function'?{async refresh(refreshSignal){
            refreshSignal.throwIfAborted();
            if(closed||!currentIdentity()||!material.visible||!permitted(id))
              throw deviceError('DISPLAY_SOURCE_STALE');
            await lease.refresh(refreshSignal);
            refreshSignal.throwIfAborted();
            if(closed||!currentIdentity()||!material.visible||!permitted(id))
              throw deviceError('DISPLAY_SOURCE_STALE');
          }}:{})};
      }catch(error){lease?.dispose?.();throw error;}
    }};
    try{
      await display.connect(passive);
      current();
      if(material.map!==texture)throw deviceError('DISPLAY_SOURCE_UNVERIFIED');
      activeId=id;activeTexture=texture;
      const state=read();
      if(!state.textureReady||state.sourceId!==id)throw deviceError('DISPLAY_SOURCE_STALE');
      return state;
    }catch(error){
      if(epoch===generation&&!closed){
        // Low-level connect commits before releasing its previous lease.
        // Preserve truthful state if that cleanup failed, but never retain a
        // disallowed source or mark an unrelated texture as the active one.
        if(error?.committed===true&&texture&&material.map===texture&&currentIdentity()&&permitted(id)){
          activeId=id;activeTexture=texture;
        }else if((texture&&material.map===texture)||!permitted(id)||!currentIdentity()){
          clear();
        }
      }
      throw error;
    }finally{if(epoch===generation)pendingId=null;}
  }
  async function refresh(){
    live();
    const epoch=generation,id=activeId;
    // Do not refresh the outgoing lease during a newer source selection.
    if(!material.visible||!id||pendingId)return read();
    try{
      await display.refresh();
      if(epoch!==generation||closed)throw deviceError('DISPLAY_SOURCE_STALE');
      live();
      const state=read();
      if(!state.textureReady||state.sourceId!==id)throw deviceError('DISPLAY_SOURCE_UNVERIFIED');
      return state;
    }catch(error){if(!closed&&epoch===generation)clear();throw error;}
  }
  display.setVisible(preference.visible);
  return Object.freeze({read,setPower,switchSource,refresh,
    clear(){live();clear();return read();},
    // Terminal revocation of this source in this device registration. New
    // approval requires a new device registration, not an old control token.
    revoke(id){if(!sourceKey(id)||!catalog.has(id))throw deviceError('DISPLAY_SOURCE_FORBIDDEN');live();revoked.add(id);
      if(activeId===id||pendingId===id)clear();return read();},
    dispose});
}

function belongsTo(root,mesh){
  const seen=new Set();
  for(let object=mesh;object&&!seen.has(object);object=object.parent){if(object===root)return true;seen.add(object);}
  return false;
}

// Core's existing registry and plugin scope supply exact entity incarnations.
// All controls are bound to that one mesh; never serialize or expose the control map.
export const poweredDisplayPlugin = {
  manifest:{id:'agentscape.powered-display',version:'1.0.0',apiVersion:1,
    requires:{core:'^1.0.0'},provides:['display.device']},
  install(world,{devices,controls},scope){
    if(!Array.isArray(devices)||devices.length<1||devices.length>32||!(controls instanceof Map))
      throw deviceError('DISPLAY_DEVICE_CONFIG');
    for(const {id,mesh,...options} of devices){
      if(!sourceKey(id)||controls.has(id)||!belongsTo(world.scene,mesh))throw deviceError('DISPLAY_DEVICE_CONFIG');
      let registered=true, control, registration;
      const device=createDisplayDevice(mesh,{...options,isCurrent:()=>registered&&(!registration||registration.isCurrent())&&!scope.signal.aborted&&
        world.getObject(id)===mesh&&world.getObject(mesh)===mesh&&belongsTo(world.scene,mesh)&&
        (options.isCurrent?.()??true)});
      scope.defer(()=>device.dispose());
      const release=()=>{registered=false;if(controls.get(id)===control)controls.delete(id);device.dispose();};
      registration=world.register(mesh,{id,type:'screen',read:device.read,onUnregister:release,
        actions:{setPower:device.setPower,setSource:device.switchSource}});
      scope.defer(registration);
      if(typeof registration.isCurrent!=='function')throw deviceError('DISPLAY_CORE_LIFETIME_REQUIRED');
      device.read();
      const invoke=async(name,value)=>{
        device.read();
        if(!registered||scope.signal.aborted||world.getObject(id)!==mesh)throw deviceError('DISPLAY_DEVICE_STALE');
        return world.invoke(mesh,name,value,{signal:scope.signal});
      };
      control=Object.freeze({
        setPower:on=>invoke('setPower',on),switchSource:sourceId=>invoke('setSource',sourceId),
        read:device.read,refresh:device.refresh,clear:device.clear,revoke:device.revoke
      });
      controls.set(id,control);
      scope.defer(release);
    }
  }
};

// A pull-based ScreenSource. It does not own the workspace, DOM or render loop.
// A source frame is passive pixel data, never interpreted as markup or instructions.
export function browserSource(session) {
  return { async open(signal) {
    const { width, height } = session, canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    const texture = new CanvasTexture(canvas); texture.colorSpace = SRGBColorSpace;
    let pending;
    async function draw() {
      const blob = await session.capture(signal);
      signal.throwIfAborted();
      // Inspect signature and IHDR before allocating a decoded bitmap from an external frame.
      const h = new DataView(await blob.slice(0, 24).arrayBuffer());
      if (h.byteLength !== 24 || h.getUint32(0) !== 0x89504e47 || h.getUint32(4) !== 0x0d0a1a0a ||
          h.getUint32(8) !== 13 || h.getUint32(12) !== 0x49484452 || h.getUint32(16) !== width ||
          h.getUint32(20) !== height) throw new RangeError('Unexpected PNG frame header');
      signal.throwIfAborted();
      const bitmap = await createImageBitmap(blob);
      try {
        signal.throwIfAborted();
        if (bitmap.width !== width || bitmap.height !== height) throw new RangeError('Unexpected frame dimensions');
        ctx.drawImage(bitmap, 0, 0);
        texture.needsUpdate = true;
      } finally { bitmap.close(); }
    }
    function refresh() { return pending ??= draw().finally(() => { pending = null; }); }
    try { await refresh(); }
    catch (error) { texture.dispose(); throw error; }
    return { texture, width, height, refresh,
      click: typeof session.click === 'function' ? (point, inputSignal) => session.click(point, inputSignal) : undefined,
      dispose() { texture.dispose(); } };
  } };
}
