import * as z from 'zod/v4';
import { modelSchema } from './SceneContracts.js';
import { sceneTransformPartialSchema } from '../../modules/world/spec/SceneTransform.js';
import { expectedSceneRevision } from './SceneControlContracts.js';

export const patchTransformParams=z.strictObject({
  id:modelSchema.shape.id,
  changes:sceneTransformPartialSchema.refine(value=>Object.keys(value).length>0,'Specify a transform change')
});
export const patchTransformInput=patchTransformParams.extend({
  worldSessionId:z.uuid(), requestId:z.uuid(), expectedRevision:expectedSceneRevision
});

/** Application operation, independent of MCP/CLI/SDK transport names.
 * run is the authenticated host's session serializer and receipt cache.
 * Local scene SDKs retain their direct hot paths.
 */
export function bindPatchTransformOperation(run) {
  return (raw,{signal}={})=>{
    const {worldSessionId,requestId,expectedRevision,id,changes}=patchTransformInput.parse(raw);
    return run(worldSessionId,s=>{
      const {scene,world}=s.host;
      if(world.simulation.running)throw new Error('POSE_PATCH_OFFLINE_ONLY');
      // No frame loop; inspectPhysics denies in-flight action and apply acquires
      // the edit lock. The host serializes all remote writes.
      const pose=scene.inspectPhysics({id});
      if(pose.revision!==expectedRevision)throw new Error('REVISION_CONFLICT');
      if(!world.store.has(id))throw new Error('OBJECT_NOT_FOUND');
      const transform={position:pose.position,quaternion:pose.quaternion,scale:world.store.get(id).object.scale.x,...changes};
      return scene.apply({expectedRevision,operations:[{type:'setTransform',id,transform}]});
    },{signal,requestId,
      // Retain the v1 receipt fingerprint exactly, including legacy alias retries.
      fingerprint:JSON.stringify(['scene_patch_transform',{id,changes,expectedRevision}])});
  };
}
