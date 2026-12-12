import {resolve} from 'node:path';
import {nativeScenePlugin} from './nativeScenePlugin.js';

export function agentScapeFiber({projectRoots=['src'],sourceHints=true}={}){
  return nativeScenePlugin({fiber:true,sourceHints,projectRoots:projectRoots.map(folder=>resolve(folder)),
    discoveryModule:'agentscape3d-engine'});
}
