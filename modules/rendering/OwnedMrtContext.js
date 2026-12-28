import {hasVerifiedThreeBridge} from './ThreeCompatibility.js';

// Three r187/r188 retain RenderObjects in a strong set keyed by MRT identity.
// Disposing an owned pass target does not release the scene materials'
// render objects; their own material/geometry remains shared with the
// authored scene. Release only the pass's unique MRT context.
export function releaseOwnedMrtContext(renderer,mrt){
  const objects=renderer?._objects?._renderObjects,contexts=renderer?._renderContexts?._renderContexts;
  if(!hasVerifiedThreeBridge('ownedMrt')||!mrt||!(objects instanceof Set)||!contexts)return 0;
  let released=0;
  for(const object of [...objects]){
    if(object.context?.mrt!==mrt)continue;
    object.dispose();released++;
  }
  for(const [key,context] of Object.entries(contexts)){
    if(context.mrt===mrt)delete contexts[key];
  }
  return released;
}
