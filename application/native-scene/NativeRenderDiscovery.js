// Observe instances, not WebGLRenderer.prototype: Three.js defines render on `this`.
const observers = new Set();
const renderers = new WeakMap();
const candidates = new Map();
let sequence = 0;
const fiberSources=new WeakMap();
const sourceHints=Object.freeze({get:object=>fiberSources.get(object)});

export function recordFiberSource(object,{entry,variable,line}){
  if(!object?.isObject3D||typeof entry!=='string'||entry.length>256||
    typeof variable!=='string'||variable.length>100||!Number.isSafeInteger(line)||line<1)return;
  fiberSources.set(object,Object.freeze({entry,variable,line,actions:Object.freeze([])}));
}

function publish(candidate) {
  for (const listener of observers) {
    try { listener(candidate); } catch (error) { console.error('Native discovery observer failed', error); }
  }
}

// Keep React and Fiber optional and use the host's own copies, including its
// hook dispatcher. Register a Canvas root, never intermediate render passes.
export function createFiberCanvas(React, {Canvas, useThree, useFrame}) {
  function Discovery() {
    const scene = useThree(state => state.scene);
    const renderer = useThree(state => state.gl);
    const current = React.useRef(null);
    React.useLayoutEffect(() => {
      const candidate = {id:'native-' + ++sequence, source:'fiber', sourceHints, scene, renderer, renders:0,
        isActive:() => candidates.get(candidate.id) === candidate};
      current.current = candidate;
      return () => {
        current.current = null;
        candidates.delete(candidate.id);
      };
    }, [scene, renderer]);
    useFrame(state => {
      const candidate = current.current;
      if (!candidate || candidate.scene !== state.scene || candidate.renderer !== state.gl ||
          !state.scene?.isScene || !state.camera?.isCamera) return;
      candidate.camera = state.camera;
      if (++candidate.renders === 1) {
        candidates.set(candidate.id, candidate);
        publish(candidate);
      }
    }, 0);
    return null;
  }
  return React.forwardRef(function AgentScapeCanvas({children,...props},ref) {
    return React.createElement(Canvas, {...props,ref}, children, React.createElement(Discovery));
  });
}

export function observeNativeRenderer(renderer) {
  if (renderers.has(renderer)) return renderers.get(renderer).release;
  const original = renderer.render;
  if (typeof original !== 'function') throw new TypeError('Renderer requires render()');
  const scenes = new WeakMap();
  const owned = new Set();
  let released = false;
  function render(scene, camera, ...rest) {
    // Discovery must never swallow errors or change the original render result.
    const result = original.call(this, scene, camera, ...rest);
    if (!released && scene?.isScene && camera?.isCamera) {
      let candidate = scenes.get(scene);
      if (!candidate) {
        candidate = { id: `native-${++sequence}`, scene, camera, renderer, renders: 0 };
        scenes.set(scene, candidate);
        owned.add(candidate.id);
        candidates.set(candidate.id, candidate);
      }
      candidate.camera = camera;
      candidate.renders++;
      if (candidate.renders === 1) publish(candidate);
    }
    return result;
  }
  renderer.render = render;
  const release = () => {
    if (released) return;
    released = true;
    if (renderer.render === render) renderer.render = original;
    for (const id of owned) candidates.delete(id);
    renderers.delete(renderer);
  };
  renderers.set(renderer, { release });
  return release;
}

export function listNativeScenes() { return [...candidates.values()]; }
export function subscribeNativeScenes(listener) {
  observers.add(listener);
  return () => observers.delete(listener);
}
