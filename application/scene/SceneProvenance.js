import {managedHostWorld} from './ManagedHostBindings.js';
import {attachWorldProvenance} from '../../modules/world/runtime/WorldProvenance.js';

// Trusted host diagnostic; no remote actor grant, no persisted authority.
export function mountSceneProvenance(scene,options={}){
  const world=managedHostWorld(scene);
  world.assertWritable();
  return attachWorldProvenance(world,options);
}
