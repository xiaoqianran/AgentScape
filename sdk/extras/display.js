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
