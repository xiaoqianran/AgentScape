import { assetIdFromRef } from '../../asset/model/AssetRef.js';
import {rotateVector,multiplyQuaternion,normalizeVector,physicsManifestForUniformScale} from '../runtime/ObjectTransform.js';
import {includeCollider} from '../runtime/ColliderBounds.js';

const identity=[0,0,0,1],xyz=([x,y,z])=>({x,y,z});
const rootColliderExtent = (spec,quaternion) => {
  // For tilted/rotated hulls use the same conservative bounds as live physics.
  // Keep the legacy unrotated radius exactly for existing layouts.
  const rotated=q=>q&&Math.hypot(q[0],q[1],q[2])>1e-10;
  if(rotated(quaternion)||rotated(spec.rotation)){
    const root=normalizeVector(quaternion||identity);
    const rotation=normalizeVector(multiplyQuaternion(root,spec.rotation||identity));
    const {x,y,z}=xyz(rotation),q={x,y,z,w:rotation[3]};
    const position=rotateVector(spec.translation||[0,0,0],root);
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    const shape={...spec,kind:spec.shape,...(spec.halfExtents?{halfExtents:xyz(spec.halfExtents)}:{})};
    if(!includeCollider(min,max,shape,xyz(position),q))return null;
    return {radius:Math.hypot(Math.max(Math.abs(min[0]),Math.abs(max[0])),Math.max(Math.abs(min[2]),Math.abs(max[2]))),minY:min[1]};
  }
  const t=spec.translation || [0,0,0];
  if (spec.shape==='box' && spec.halfExtents?.length===3) {
    const [hx,hy,hz]=spec.halfExtents;
    return {radius:Math.hypot(t[0],t[2])+Math.hypot(hx,hz),minY:t[1]-hy};
  }
  if (spec.shape==='cylinder' && Number.isFinite(spec.radius) && Number.isFinite(spec.halfHeight)) {
    return {radius:Math.hypot(t[0],t[2])+spec.radius,minY:t[1]-spec.halfHeight};
  }
  if (spec.shape==='capsule' && Number.isFinite(spec.radius) && Number.isFinite(spec.halfHeight)) {
    return {radius:Math.hypot(t[0],t[2])+spec.radius,minY:t[1]-(spec.halfHeight+spec.radius)};
  }
  if (spec.shape==='convexHull' && Array.isArray(spec.vertices)) {
    let radius=0,minY=Infinity;
    for(let i=0;i+2<spec.vertices.length;i+=3) {
      radius=Math.max(radius,Math.hypot(t[0]+spec.vertices[i],t[2]+spec.vertices[i+2]));
      minY=Math.min(minY,t[1]+spec.vertices[i+1]);
    }
    if (Number.isFinite(minY)) return {radius,minY};
  }
  return null;
};

export function manifestFootprint(manifest,quaternion) {
  const colliders=manifest?.physics?.colliders || [];
  if (!colliders.length) return {checked:false,reason:'ROOT_COLLIDER_UNAVAILABLE'};
  let radius=.01,minY=Infinity;
  for(const collider of colliders) {
    const extent=rootColliderExtent(collider,quaternion);
    if (!extent) return {checked:false,reason:'ROOT_COLLIDER_UNSUPPORTED',shape:collider.shape || null};
    radius=Math.max(radius,extent.radius);
    minY=Math.min(minY,extent.minY);
  }
  return {
    checked:true,radius,minY,
    coverage:Object.values(manifest.parts || {}).some((part)=>part.physics?.colliders?.length)?'root-only':'full-root'
  };
}

const candidatePoints = ({minX,maxX,minZ,maxZ,step=1}) => {
  const cx=(minX+maxX)/2,cz=(minZ+maxZ)/2;
  const nx=Math.max(0,Math.floor((maxX-minX)/(2*step)));
  const nz=Math.max(0,Math.floor((maxZ-minZ)/(2*step)));
  const values=[];
  for(let ix=-nx;ix<=nx;ix++) for(let iz=-nz;iz<=nz;iz++) {
    const x=cx+ix*step,z=cz+iz*step;
    if(x<minX-1e-9||x>maxX+1e-9||z<minZ-1e-9||z>maxZ+1e-9) continue;
    values.push({x,z,d2:(x-cx)**2+(z-cz)**2});
  }
  return values.sort((a,b)=>a.d2-b.d2 || a.z-b.z || a.x-b.x);
};

const circlesOverlap=(a,b,clearance)=>Math.hypot(a.x-b.x,a.z-b.z)<a.radius+b.radius+clearance-1e-9;

const normalizeLayout=(layout)=>{
  if(!layout?.bounds || !Number.isFinite(layout.groundY)) return {checked:false,reason:'WORLD_LAYOUT_UNAVAILABLE'};
  const [minX,minZ]=layout.bounds.min || [],[maxX,maxZ]=layout.bounds.max || [];
  if(![minX,minZ,maxX,maxZ].every(Number.isFinite) || minX>=maxX || minZ>=maxZ) return {checked:false,reason:'WORLD_LAYOUT_INVALID'};
  return {checked:true,minX,minZ,maxX,maxZ,groundY:layout.groundY,margin:Number.isFinite(layout.margin)?Math.max(0,layout.margin):.5};
};

const checkPosition=(manifest,footprint,position,{layout,reserved=[],poseClear,clearance=.35,quaternion}={})=>{
  const circle={x:position[0],z:position[2],radius:footprint.radius};
  if(circle.x-footprint.radius<layout.minX+layout.margin || circle.x+footprint.radius>layout.maxX-layout.margin || circle.z-footprint.radius<layout.minZ+layout.margin || circle.z+footprint.radius>layout.maxZ-layout.margin) return {checked:true,clear:false,reason:'OUTSIDE_LAYOUT_BOUNDS',circle};
  if(reserved.some((other)=>circlesOverlap(circle,other,clearance))) return {checked:true,clear:false,reason:'BATCH_FOOTPRINT_OVERLAP',circle};
  const physics=quaternion?poseClear?.(manifest,position,{quaternion}):poseClear?.(manifest,position);
  if(!physics?.checked) return {checked:false,clear:false,reason:physics?.reason || 'LAYOUT_PHYSICS_UNAVAILABLE',circle,physics};
  if(!physics.clear) return {checked:true,clear:false,reason:'WORLD_POSE_BLOCKED',blockedBy:physics.blockedBy || [],circle,physics};
  return {checked:true,clear:true,circle,physics};
};

export function preflightWorldPosition(manifest,position,{layout,poseClear,occupied=[],clearance=.35,quaternion}={}){
  const normalized=normalizeLayout(layout);
  if(!normalized.checked) return normalized;
  if(!Array.isArray(position) || position.length!==3 || !position.every(Number.isFinite)) return {checked:false,reason:'WORLD_POSITION_INVALID'};
  const footprint=manifestFootprint(manifest,quaternion);
  if(!footprint.checked) return footprint;
  const reserved=[];
  for(const item of occupied){
    if(!item?.manifest || !Array.isArray(item.position) || item.position.length!==3) return {checked:false,reason:'OCCUPIED_POSITION_INVALID'};
    const other=manifestFootprint(item.manifest,item.quaternion);
    if(!other.checked) return {checked:false,reason:other.reason,occupiedId:item.id || null};
    reserved.push({x:item.position[0],z:item.position[2],radius:other.radius});
  }
  const verdict=checkPosition(manifest,footprint,position,{layout:normalized,reserved,poseClear,clearance,quaternion});
  return {...verdict,coverage:footprint.coverage,status:verdict.clear?(footprint.coverage==='root-only'?'provisional':'ready'):'rejected'};
}

export function composeWorldLayout(requests,{getManifest,poseClear,layout,clearance=.35}={}) {
  const normalized=normalizeLayout(layout);
  if(!normalized.checked) return {status:'rejected',reason:normalized.reason,placements:[],issues:[]};
  const {minX,minZ,maxX,maxZ,groundY,margin}=normalized;
  const reserved=[]; const placements=[]; const issues=[];
  let provisional=false;

  for(const request of requests) {
    const assetId=assetIdFromRef(request.assetRef);
    if (!assetId) continue;
    const manifest=getManifest(assetId,request);
    const footprint=manifestFootprint(manifest,request.quaternion);
    if (!footprint.checked) return {status:'rejected',reason:footprint.reason,placements,issues:[...issues,{id:request.id || null,assetId,reason:footprint.reason}]};
    if (footprint.coverage==='root-only') { provisional=true; issues.push({id:request.id || null,assetId,reason:'ARTICULATED_LAYOUT_ROOT_ONLY'}); }
    // Auto-grounding uses the model origin as the lower anchor when its
    // simplified collision hull omits legs/base (e.g. a seat collider).
    const groundPositionY=groundY-Math.min(0,footprint.minY)+.01;
    const test=(position)=>{
      const verdict=checkPosition(manifest,footprint,position,{layout:normalized,reserved,poseClear,clearance,quaternion:request.quaternion});
      return verdict.clear?{ok:true,circle:verdict.circle,physics:verdict.physics}:{ok:false,reason:verdict.reason,blockedBy:verdict.blockedBy || []};
    };

    let position=request.position ? [...request.position] : null;
    let mode='explicit';
    const explicitGroundY=groundY-Math.min(0,footprint.minY);
    if(position && footprint.minY<=0 && Math.abs(position[1]-explicitGroundY)<=.03) {
      position[1]=Number(groundPositionY.toFixed(4));
      mode='explicit-grounded';
    }
    let verdict=position ? test(position) : null;
    if (!position) {
      mode='auto';
      const autoY=groundPositionY;
      const step=Math.max(.5,Math.min(2,footprint.radius));
      for(const point of candidatePoints({minX:minX+margin+footprint.radius,maxX:maxX-margin-footprint.radius,minZ:minZ+margin+footprint.radius,maxZ:maxZ-margin-footprint.radius,step})) {
        const candidate=[Number(point.x.toFixed(4)),Number(autoY.toFixed(4)),Number(point.z.toFixed(4))];
        const result=test(candidate);
        if (result.ok) { position=candidate; verdict=result; break; }
      }
    }
    if (!position || !verdict?.ok) return {status:'rejected',reason:verdict?.reason || 'NO_LAYOUT_POSITION',placements,issues:[...issues,{id:request.id || null,assetId,reason:verdict?.reason || 'NO_LAYOUT_POSITION',blockedBy:verdict?.blockedBy || []}]};
    reserved.push(verdict.circle);
    placements.push({id:request.id || null,assetId,position,mode,radius:Number(footprint.radius.toFixed(4)),coverage:footprint.coverage});
  }
  return {status:provisional?'provisional':'ready',reason:provisional?'ARTICULATED_LAYOUT_ROOT_ONLY':null,placements,issues};
}


export function composeNearPlacement(subjectManifest,targetManifest,targetPosition,{subjectY=0,distance=null,poseClear,clearance=.35,subjectQuaternion,targetQuaternion}={}) {
  const subject=manifestFootprint(subjectManifest,subjectQuaternion),target=manifestFootprint(targetManifest,targetQuaternion);
  if (!subject.checked) return {checked:false,reason:subject.reason,source:'subject-footprint'};
  if (!target.checked) return {checked:false,reason:target.reason,source:'target-footprint'};
  const minimum=subject.radius+target.radius+clearance;
  const spacing=distance == null ? minimum : Number(distance);
  if (!Number.isFinite(spacing) || spacing<=0) return {checked:false,reason:'NEAR_DISTANCE_INVALID'};
  if (spacing+1e-9<minimum) return {checked:false,reason:'NEAR_DISTANCE_TOO_SMALL',minimumDistance:minimum,requestedDistance:spacing};
  const [x,,z]=targetPosition;
  const candidates=[[x+spacing,subjectY,z],[x-spacing,subjectY,z],[x,subjectY,z+spacing],[x,subjectY,z-spacing]];
  const blocked=[];
  for (const position of candidates) {
    const result=subjectQuaternion?poseClear(subjectManifest,position,{quaternion:subjectQuaternion}):poseClear(subjectManifest,position);
    if (result?.checked && result.clear) return {
      checked:true,position:position.map((v)=>Number(v.toFixed(4))),distance:Number(spacing.toFixed(4)),
      mode:distance == null?'runtime-derived':'explicit',coverage:subject.coverage
    };
    blocked.push({position,reason:result?.reason || (result?.checked?'WORLD_POSE_BLOCKED':'LAYOUT_PHYSICS_UNAVAILABLE'),blockedBy:result?.blockedBy || []});
  }
  return {checked:false,reason:'NEAR_NO_CLEAR_POSE',distance:spacing,blocked};
}

const observedCenter=(observation)=>{
  const point=observation?.localization?.kind==='point-scale' ? observation.localization.center : observation?.center;
  return Array.isArray(point)&&point.length===3&&point.every(Number.isFinite) ? [...point] : null;
};

export function composeObservedNearPlacement(subjectManifest,observation,{layout,poseClear,distance=null,clearance=.35,maxDistance=3,occupied=[],quaternion}={}){
  const normalized=normalizeLayout(layout);
  if(!normalized.checked) return {checked:false,reason:normalized.reason};
  const footprint=manifestFootprint(subjectManifest,quaternion);
  if(!footprint.checked) return {checked:false,reason:footprint.reason,source:'subject-footprint'};
  const center=observedCenter(observation);
  if(!center) return {checked:false,reason:'OBSERVATION_LOCALIZATION_UNAVAILABLE'};
  if(typeof poseClear!=='function') return {checked:false,reason:'LAYOUT_PHYSICS_UNAVAILABLE'};
  const reserved=[];
  for(const item of occupied){
    if(!item?.manifest || !Array.isArray(item.position) || item.position.length!==3) return {checked:false,reason:'OCCUPIED_POSITION_INVALID'};
    const other=manifestFootprint(item.manifest,item.quaternion);
    if(!other.checked) return {checked:false,reason:other.reason,occupiedId:item.id || null};
    reserved.push({x:item.position[0],z:item.position[2],radius:other.radius});
  }
  const explicit=distance!=null;
  const observedScale=Number.isFinite(observation?.localization?.scale)&&observation.localization.scale>0 ? observation.localization.scale : 0;
  const startDistance=explicit ? Number(distance) : Math.max(footprint.radius+clearance+.25,Math.min(1.5,observedScale+footprint.radius+clearance));
  if(!Number.isFinite(startDistance)||startDistance<=0) return {checked:false,reason:'NEAR_DISTANCE_INVALID'};
  const limit=Math.max(startDistance,Number.isFinite(maxDistance)?maxDistance:3);
  const groundY=normalized.groundY-footprint.minY+.01;
  const directions=[[1,0],[-1,0],[0,1],[0,-1],[Math.SQRT1_2,Math.SQRT1_2],[-Math.SQRT1_2,Math.SQRT1_2],[Math.SQRT1_2,-Math.SQRT1_2],[-Math.SQRT1_2,-Math.SQRT1_2]];
  const blocked=[];
  for(let radius=startDistance;radius<=limit+1e-9;radius+=.35){
    for(const [dx,dz] of directions){
      const position=[Number((center[0]+dx*radius).toFixed(4)),Number(groundY.toFixed(4)),Number((center[2]+dz*radius).toFixed(4))];
      const bounds=checkPosition(subjectManifest,footprint,position,{layout:normalized,reserved,poseClear,clearance,quaternion});
      if(bounds.checked&&bounds.clear) return {
        checked:true,status:footprint.coverage==='root-only'?'provisional':'ready',position,
        distance:Number(Math.hypot(position[0]-center[0],position[2]-center[2]).toFixed(4)),
        requestedDistance:explicit?startDistance:null,mode:explicit?'observation-explicit':'observation-auto',
        observationId:observation?.id||null,anchor:[...center],radius:Number(footprint.radius.toFixed(4)),coverage:footprint.coverage,collisionVerified:true
      };
      blocked.push({position,reason:bounds.reason,blockedBy:bounds.blockedBy||[]});
    }
  }
  return {checked:false,reason:'OBSERVATION_NEAR_NO_CLEAR_POSE',observationId:observation?.id||null,anchor:center,startDistance,maxDistance:limit,blocked};
}

// A bounded single-floor access layout. Axis u is right from the entrance,
// axis v is into the room. All dimensions derive from the live environment.
export function composeAccessLayout(requests,{getManifest,poseClear,layout,access,clearance=.35}={}){
  const bounds=normalizeLayout(layout);
  const rejected=(reason,id=null,attempts=0)=>({status:'rejected',reason,placements:[],issues:[{reason,id}],attempts});
  if(!bounds.checked)return rejected(bounds.reason);
  const {minX,maxX,minZ,maxZ,groundY,margin}=bounds;
  const cx=(minX+maxX)/2,cz=(minZ+maxZ)/2;
  const alongX=['east','west'].includes(access.entrySide);
  const halfU=(alongX?maxZ-minZ:maxX-minX)/2-margin;
  const halfV=(alongX?maxX-minX:maxZ-minZ)/2-margin;
  const sign=['north','west'].includes(access.entrySide)?1:-1;
  const world=(u,v,y)=>alongX?[cx+sign*v,y,cz-sign*u]:[cx+sign*u,y,cz+sign*v];
  const local=([x,,z])=>alongX?[-sign*(z-cz),sign*(x-cx)]:[sign*(x-cx),sign*(z-cz)];
  // Constrain the grid size before constructing candidates (bounded single room).
  if(halfU>32||halfV>32)return rejected("ACCESS_LAYOUT_BOUNDS_LIMIT");
  const halfAisle=access.aisleWidth/2;
  const items=requests.map(request=>{
    const assetId=assetIdFromRef(request.assetRef),manifest=getManifest(assetId,request);
    return {request,assetId,manifest,footprint:manifestFootprint(manifest,request.quaternion)};
  });
  const invalid=items.find(item=>!item.footprint.checked);
  if(invalid)return rejected(invalid.footprint.reason,invalid.request.id);
  const actor=items.find(item=>item.request.id===access.actorId);
  if(actor?.manifest.type!=='agent'||actor.manifest.physics?.body!=='kinematic')return rejected('ACCESS_ACTOR_UNAVAILABLE',access.actorId);
  const actorRadius=actor.footprint.radius;
  if(halfAisle<actorRadius+.1||halfU<=halfAisle||halfV<=actorRadius+.4)return rejected('ACCESS_AISLE_TOO_NARROW',access.actorId);
  const stations=new Map(access.stations.map(station=>[station.entityId,station.side==='left'?-1:1]));
  const entryV=-halfV+actorRadius+.35,exitV=halfV-actorRadius-.35;
  const y=groundY-actor.footprint.minY+.01;
  const entry=world(0,entryV,y),exit=world(0,exitV,y);
  const ordered=[actor,...items.filter(item=>item!==actor).sort((a,b)=>
    Number(stations.has(b.request.id))-Number(stations.has(a.request.id))||
    b.footprint.radius-a.footprint.radius||a.request.id.localeCompare(b.request.id))];
  const placed=[],reserved=[],approaches=[];
  let attempts=0,limit=false,lastId=null;
  const maxChecks=4096;
  // Stable seeded candidate offsets without dependence on Math.random.
  let random=access.seed>>>0;
  const shuffle=values=>{
    for(let i=values.length-1;i>0;i--){
      random=(Math.imul(random,1664525)+1013904223)>>>0;
      const j=random%(i+1); [values[i],values[j]]=[values[j],values[i]];
    }
    return values;
  };
  const candidates=ordered.map(item=>{
    if(item===actor)return [entry];
    const r=item.footprint.radius, p=item.request.position;
    if(p)return [[...p]];
    const iy=groundY-Math.min(0,item.footprint.minY)+.01,side=stations.get(item.request.id);
    const vMin=-halfV+r,vMax=halfV-r,uMin=halfAisle+r+.05,uMax=halfU-r;
    if(uMin>uMax||vMin>vMax)return [];
    const grid=side?candidatePoints({minX:uMin,maxX:uMin,minZ:vMin,maxZ:vMax,step:.75})
      :candidatePoints({minX:uMin,maxX:uMax,minZ:vMin,maxZ:vMax,step:.75});
    return shuffle(grid.flatMap(({x,z})=>(side?[side]:[-1,1]).map(s=>world(s*x,z,iy)))).slice(0,256);
  });
  function search(index){
    if(index===ordered.length)return true;
    const item=ordered[index],id=item.request.id,r=item.footprint.radius;
    const side=stations.get(id);
    for(const position of candidates[index]){
      if(++attempts>maxChecks){limit=true;return false;}
      const [u,v]=local(position);
      if(item!==actor&&Math.abs(u)-r<halfAisle-.000001)continue;
      const check=checkPosition(item.manifest,item.footprint,position,{layout:bounds,reserved,poseClear,clearance,quaternion:item.request.quaternion});
      if(!check.clear)continue;
      const clashesApproach=approaches.some(approach=>circlesOverlap(check.circle,approach.circle,.05));
      if(clashesApproach)continue;
      let approach=null;
      if(side){
        const ap=world(u-side*(r+actorRadius+.1),v,y);
        const verdict=checkPosition(actor.manifest,actor.footprint,ap,{layout:bounds,reserved,poseClear,clearance:.05,quaternion:actor.request.quaternion});
        if(!verdict.clear||circlesOverlap(verdict.circle,check.circle,.05))continue;
        approach={entityId:id,position:ap,circle:verdict.circle};
      }
      reserved.push(check.circle);
      placed.push({id,assetId:item.assetId,position,mode:item.request.position?'explicit':'access-layout',
        radius:r,coverage:item.footprint.coverage});
      if(approach)approaches.push(approach);
      if(search(index+1))return true;
      if(approach)approaches.pop();
      placed.pop();reserved.pop();
      if(limit)return false;
    }
    lastId=id;return false;
  }
  if(!search(0))return rejected(limit?'ACCESS_LAYOUT_BUDGET_EXCEEDED':'ACCESS_LAYOUT_NO_POSITION',lastId,Math.min(attempts,maxChecks));
  const provisional=placed.some(p=>p.coverage==='root-only');
  return {status:provisional?'provisional':'ready',reason:provisional?'ARTICULATED_LAYOUT_ROOT_ONLY':null,
    placements:requests.map(req=>placed.find(p=>p.id===req.id)),issues:[],attempts,
    access:{entry,exit,aisleWidth:access.aisleWidth,axis:alongX?'z':'x',axisCenter:alongX?cz:cx,
      actorId:access.actorId,actorRadius,approaches:approaches.map(({entityId,position})=>({entityId,position}))}};
}

// Run after relation placement and any repair. A layout plan is never
// sufficient evidence for reachability in the actual current NavMesh.
export async function verifyAccessLayout(runtime,report){
  const access=report.access;
  if(!access)return report;
  const fail=(reason,id=null,checks=[])=>({...report,status:'rejected',reason,issues:[...report.issues,{reason,id}],access:{...access,checks}});
  const coord=access.axis==='x'?0:2,start=runtime.physics?.getPosition?.(access.actorId);
  if(!start||Math.hypot(...start.map((v,i)=>v-access.entry[i]))>.2)return fail('ACCESS_ENTRY_POSE_CHANGED',access.actorId);
  for(const placement of report.placements){
    if(placement.id===access.actorId)continue;
    const position=runtime.physics.getPosition(placement.id);
    if(!position||Math.abs(position[coord]-access.axisCenter)-placement.radius<access.aisleWidth/2-.001)return fail('ACCESS_AISLE_BLOCKED',placement.id);
    if(access.approaches.some(a=>a.entityId===placement.id)&&Math.hypot(...position.map((v,i)=>v-placement.position[i]))>.05)return fail('ACCESS_STATION_POSE_CHANGED',placement.id);
  }
  if(typeof runtime.navigation?.findPath!=='function')return fail('ACCESS_NAVIGATION_UNAVAILABLE');
  const checks=[];
  // Query actual body geometry along the straight reserved lane, including
  // lateral margins. Recast alone cannot prove physics clearance, and the
  // finite samples are not a continuous collision sweep.
  const record=runtime.store.get(access.actorId);
  const manifest=record.physicsScale===undefined?record.manifest:physicsManifestForUniformScale(record.manifest,record.physicsScale);
  const quaternion=runtime.physics.getRotation?.(access.actorId);
  const queryOptions={excludeIds:[access.actorId],...(quaternion?{quaternion}:{})};
  const cross=access.aisleWidth/2-access.actorRadius-.02;
  const count=Math.ceil(Math.hypot(...access.exit.map((v,i)=>v-access.entry[i]))/.25);
  let samples=0;
  for(let i=0;i<=count;i++)for(const offset of [-cross,0,cross]){
    const position=access.entry.map((v,axis)=>v+(access.exit[axis]-v)*i/Math.max(1,count));
    position[coord]+=offset;
    const verdict=runtime.physics.checkManifestPose(manifest,position,queryOptions);
    samples++;
    if(!verdict.checked||!verdict.clear)return fail('ACCESS_PHYSICS_BLOCKED',access.actorId,[{position,samples,blockedBy:verdict.blockedBy||[]}]);
  }
  for(const target of [{entityId:null,position:access.exit},...access.approaches]){
    const verdict=runtime.physics.checkManifestPose(manifest,target.position,queryOptions);
    if(!verdict.checked||!verdict.clear)return fail('ACCESS_APPROACH_BLOCKED',target.entityId,checks);
    const route=await runtime.navigation.findPath(start,target.position,{maxSnapDistance:.2,endTolerance:.2});
    const path=route.path||[],end=path.at(-1);
    const nearEnd=end&&Math.hypot(...end.map((v,i)=>v-target.position[i]))<=.25;
    const inAisle=target.entityId!==null||path.every(p=>Math.abs(p[coord]-access.axisCenter)<=access.aisleWidth/2-access.actorRadius+.05);
    checks.push({entityId:target.entityId,position:target.position,reachable:route.reachable===true&&Boolean(nearEnd)&&inAisle,
      path,cost:route.cost??null,reason:route.reason??null});
    if(!checks.at(-1).reachable)return fail('ACCESS_ROUTE_BLOCKED',target.entityId,checks);
  }
  return {...report,access:{...access,checks,physicsSamples:samples}};
}
