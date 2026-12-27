import {createPoseRecord} from '../../../foundation/PoseRecord.js';
import {WorldSpatialQueries} from './spatial/WorldSpatialQueries.js';
import {parseScenePresentation} from './ScenePresentationSchema.js';
import {axisQuaternion,multiplyQuaternion,worldPoseOf} from './ObjectTransform.js';
import {blankWorldData} from '../content/blankWorldData.js';
export function createBlankHeadlessWorld({id='blank-world'}={}){
  const environment=blankWorldData(id,createPoseRecord());
  return {...environment,navigationColliders:environment.colliders};
}
export const headlessHost={
  createScene:()=>new Set(),acceptsRoot:r=>!!r?.transform,
  placeholder:createPoseRecord,prepare(){},release(){},
  spatial:options=>new WorldSpatialQueries(options),
  nativePosition:(_scene,node)=>{const [x,y,z]=worldPoseOf(node).position;return {x,y,z};},
  rotation:angles=>angles.reduce((q,a,i)=>multiplyQuaternion(q,axisQuaternion([+(i===0),+(i===1),+(i===2)],a*Math.PI/180)),[0,0,0,1]),
  presentation:(_scene,notify)=>{
    let state=null;
    return {snapshot:()=>structuredClone(state),replace(input={}){
      const s=parseScenePresentation(input);state=s.camera||s.lights.length||s.environment||s.cloudPreset?s:null;
      notify(structuredClone(state),null);return structuredClone(state);
    },dispose(){state=null;}};
  }
};
