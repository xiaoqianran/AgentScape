import { SpatialQueries } from '../systems/SpatialQueries.js';
import {worldPoseOf,rotateVector,addScaledVector,subtractVector,normalizeVector} from '../ObjectTransform.js';
import {point,xyz,entryFromBounds,unionBox} from './SpatialValues.js';

const transformed=(pose,local)=>addScaledVector(pose.position,rotateVector(local.map((v,i)=>v*pose.scale[i]),pose.quaternion));
const rounded=a=>a.map(n=>Number(n.toFixed(3)));

// The solver supplies geometry; queries and scene relations share the same algorithms as Studio.
export class WorldSpatialQueries extends SpatialQueries {
  position(root){return point(worldPoseOf(root).position);}
  point(x,y,z){return {x,y,z};}
  entry(id,root){
    const body=this.physics.entries?.get(id);
    const bounds=[this.physics.manipulationBounds(id),...[...(body?.parts.keys()??[])].map(k=>this.physics.manipulationBounds(id,k))].filter(Boolean);
    if(bounds.length){
      const box=bounds.map(b=>entryFromBounds(id,b.min,b.max).box).reduce(unionBox);
      return entryFromBounds(id,xyz(box.min),xyz(box.max));
    }
    // A visual-only entity has a position, but its geometry is unknown without an authored extent.
    const position=worldPoseOf(root).position,e=entryFromBounds(id,position,position);
    e.bounds.geometryAvailable=false;return e;
  }
  translate(entry,from,to){
    const delta=subtractVector(xyz(to),xyz(from));return entryFromBounds(entry.id,addScaledVector(xyz(entry.box.min),delta),addScaledVector(xyz(entry.box.max),delta));
  }
  raycast(origin,direction,maxDistance=100){
    if(!(Number.isFinite(maxDistance)&&maxDistance>0)||!direction.some(Boolean))return [];
    const target=addScaledVector(origin,normalizeVector(direction),maxDistance),hits=[],excludeIds=[];
    while(hits.length<this.store.list().length){
      const hit=this.physics.raycast(origin,target,{excludeIds});
      if(!hit?.id||excludeIds.includes(hit.id))break;
      excludeIds.push(hit.id);hits.push({id:hit.id,distance:Number(hit.distance.toFixed(3)),point:rounded(hit.point)});
    }
    return hits;
  }
  // No visual meshes exist here, so the physical broad phase cannot disprove a visual overlap.
  visualOverlapDisproved(){return false;}
  getSupportSurface(targetId,surfaceId){
    const r=this.interactionRecord(targetId);if(!r)return null;
    if(r.source==='native'){
      const q=this.physics.getRotation(targetId);
      if(this.physics.manipulationBody(targetId)?.body!=='fixed'||!q||1-Math.abs(q[3])>1e-6)return null;
    }
    const s=surfaceId?r.manifest.surfaces?.find(x=>x.id===surfaceId):r.manifest.surfaces?.[0];
    if(!s)return null;const t=worldPoseOf(r.object);
    return {targetId,id:s.id,center:point(transformed(t,s.localPosition)),size:[s.size[0]*Math.abs(t.scale[0]),s.size[1]*Math.abs(t.scale[2])]};
  }
  getReceptacle(targetId,receptacleId){
    const r=this.store.get(targetId),defs=r.manifest.receptacles??[],d=receptacleId?defs.find(x=>x.id===receptacleId):defs[0];
    if(!d)return null;const t=worldPoseOf(r.object),min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(let mask=0;mask<8;mask++){
      const v=transformed(t,d.localPosition.map((c,i)=>c+d.size[i]*((mask>>i&1)-.5)));
      for(let i=0;i<3;i++){min[i]=Math.min(min[i],v[i]);max[i]=Math.max(max[i],v[i]);}
    }
    const {box,center,size}=entryFromBounds(targetId,min,max);return {targetId,id:d.id,box,center,size};
  }
}
