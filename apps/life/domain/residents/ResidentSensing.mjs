// Trusted Hosted Life composition. The existing optional scene extension owns
// both the physical moisture model and its versioned JSON. Life owns only when
// to mount it and include the live value in its canonical owner checkpoint.
import {mountSceneSurfaceAcoustics,surfaceAcousticsStateCodec} from '../../../../application/scene/SceneSurfaceAcoustics.js';
export {surfaceAcousticsStateCodec};

const fail=()=>Object.assign(Error('LIFE_SURFACE_SENSING_CONFIG'),{code:'LIFE_SURFACE_SENSING_CONFIG'});

export function createResidentSensing(config){
  if(config!==undefined&&(!config||typeof config!=='object'||Array.isArray(config)||
      ![Object.prototype,null].includes(Object.getPrototypeOf(config))||
      Object.keys(config).some(key=>key!=='surfaces'&&key!=='sources')||!Object.hasOwn(config,'surfaces')))throw fail();
  // The explicit local owner config is detached once. Snapshot data and
  // callbacks cannot be injected through this host option.
  const options=config===undefined?null:structuredClone(config);
  let scene=null,handle=null;
  return Object.freeze({
    enabled:options!==null,
    bind(current){
      handle?.dispose();handle=null;scene=null;
      if(!options)return false;
      const snapshot=current.extensionState.get(surfaceAcousticsStateCodec.id);
      handle=mountSceneSurfaceAcoustics(current,{...options,snapshot});
      scene=current;
      return snapshot===undefined;
    },
    async save(current){
      if(options){
        if(scene!==current||!handle)throw fail();
        await current.extensionState.set(surfaceAcousticsStateCodec.id,handle.snapshot(),{required:true});
      }
      return (await current.save()).value;
    }
  });
}
