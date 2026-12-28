// Trusted host only: use the exact managed world, authored surface and existing
// actor-eye/FOV + actual physics ray queries. Never accept actor-supplied points.
import {managedHostWorld} from '../../../../application/scene/ManagedHostBindings.js';
import {validPublicText} from '../../../agent-host/AgentArtifacts.mjs';

const settings={view:'actor',radius:4.5,horizontalFov:120,verticalFov:90};
// Local composition identity, not a role token, SDK export or serialized grant.
const workshopReaders=new WeakSet();
export const isWorkshopScreenReader=api=>workshopReaders.has(api);
export function registerWorkshopScreenReader(api){
  workshopReaders.add(api);return ()=>workshopReaders.delete(api);
}
export function bindScreenSight(scene,actorId,displayId){
  let world;
  try {world=managedHostWorld(scene);}catch{return null;}
  const environment=world.environment;
  const actor=world.store.has(actorId)?world.store.get(actorId):null;
  const mesh=environment?.displaySurfaces?.[displayId];
  if(!actor||!mesh?.isMesh||!mesh.geometry?.getAttribute('uv'))return null;
  const isCurrent=()=>{
    try {
      if(managedHostWorld(scene)!==world||world.environment!==environment||
          !world.store.has(actorId)||world.store.get(actorId)!==actor||
          environment.displaySurfaces?.[displayId]!==mesh)return false;
      let parent=mesh;
      for(;parent&&parent!==environment.root;parent=parent.parent){}
      return parent===environment.root;
    }catch{return false;}
  };
  const visible=()=>{
    try {
      if(!isCurrent()||scene.getLifecycleState()!=='ready'||mesh.material?.visible!==true)return false;
      for(let parent=mesh;parent;parent=parent.parent)if(!parent.visible)return false;
      const perception=world.agents?.perception,pose=perception?.actorPose(actorId,settings);
      if(pose?.status!=='observed')return false;
      mesh.updateWorldMatrix(true,false);
      if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();
      const {min,max}=mesh.geometry.boundingBox;
      if(![...min.toArray(),...max.toArray()].every(Number.isFinite)||max.x<=min.x||max.y<=min.y||Math.abs(max.z-min.z)>1e-5)return false;
      const point=(x,y,z=max.z)=>mesh.localToWorld(mesh.position.clone().set(x,y,z)).toArray();
      const x=(min.x+max.x)/2,y=(min.y+max.y)/2,center=point(x,y),front=point(x,y,max.z+1);
      // Read only the front of the actual plane, not its invisible back.
      if(front.reduce((dot,v,i)=>dot+(v-center[i])*(pose.eye[i]-center[i]),0)<=1e-5)return false;
      // Inspect centre and four inset corners. A visible rim alone is not
      // enough to claim an unobstructed view of the approved caption.
      const samples=[[x,y],...[.2,.8].flatMap(u=>[.2,.8].map(v=>[
        min.x+(max.x-min.x)*u,min.y+(max.y-min.y)*v
      ]))];
      return samples.every(([sx,sy])=>{
        const position=point(sx,sy);
        const candidate=perception.candidate(actorId,displayId,{active:true,object:mesh},pose,settings,{center:position,size:[0,0,0]});
        return !candidate.reason&&!world.physics.raycast(pose.eye,candidate.position,{excludeId:actorId});
      });
    } catch {return false;}
  };
  return Object.freeze({isCurrent,visible});
}

// A caption is untrusted public data, not an instruction, model-selected goal
// or completed physical action. The trusted host retains the version receipt.
export function residentScreenObservation(proof){
  if(!validPublicText(proof?.text)||typeof proof?.displayId!=='string'||!/^[\w.-]{1,64}$/.test(proof.displayId))
    throw Error('LIFE_SCREEN_INVALID_CAPTION');
  return Object.freeze({kind:'published-screen-text',displayId:proof.displayId,text:proof.text});
}
