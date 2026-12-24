import * as THREE from 'three';
import {ConvexHull} from 'three/addons/math/ConvexHull.js';

const fail=code=>Object.assign(new Error(code),{code});
const MAX_NODES=1024,MAX_VERTICES=200000,MAX_COLLIDERS=64;
const close=(a,b)=>a.elements.every((value,index)=>Math.abs(value-b.elements[index])<1e-6);
const identityScale=new THREE.Vector3(1,1,1);
const internal=object=>object.userData?.agentscapeInternal===true||object.userData?.editorOverlay===true||
  ['AgentScapeCodeWorldGizmo','AgentScapeCodeWorldEditOutline'].includes(object.name);

export function containsNativeObject(root,object){
  for(let current=object;current;current=current.parent)if(current===root)return true;
  return false;
}
export function overlapsNativeObject(a,b){return containsNativeObject(a,b)||containsNativeObject(b,a);}
export function isBorrowedNativeRoot(host,owned,object){
  return object!==host&&containsNativeObject(host,object)&&!overlapsNativeObject(owned,object);
}

// Capture the finite nodes already admitted by mesh-bounds. Checking these
// inexpensive local fields never walks a scene tree or reads vertex arrays.
// BufferAttribute edits must signal needsUpdate, or explicitly rebuild.
export function watchNativeColliderGeometry(root) {
  const records=[],stack=[root];
  const version=attribute=>attribute?.data?.version ?? attribute?.version;
  const deformedMaterial=m=>Boolean(m?.isShaderMaterial||m?.displacementMap);
  const deformed=object=>Boolean(object.isSkinnedMesh||object.isInstancedMesh||object.isBatchedMesh||
    object.morphTargetInfluences?.length||
    (Array.isArray(object.material)?object.material.some(deformedMaterial):deformedMaterial(object.material)));
  while(stack.length) {
    const node=stack.pop(),attribute=node.isMesh?node.geometry?.getAttribute('position'):null;
    records.push({node,parent:node.parent,count:node.children.length,visible:node.visible,
      local:node===root?null:node.matrixAutoUpdate
        ? [...node.position.toArray(),...node.quaternion.toArray(),...node.scale.toArray()]
        : node.matrix.elements.slice(),
      auto:node.matrixAutoUpdate,geometry:node.geometry,attribute,version:version(attribute),deformed:deformed(node)});
    if(node.visible!==false)stack.push(...node.children);
  }
  return () => records.some(record=>{
    const {node,attribute,local}=record;
    if(node.visible!==record.visible || node.children.length!==record.count || node.geometry!==record.geometry ||
      (node.isMesh && (node.geometry?.getAttribute('position')!==attribute || version(attribute)!==record.version ||
        deformed(node)!==record.deformed)))return true;
    if(!local)return false; // Root rigid pose is validated by the host.
    if(node.parent!==record.parent||node.matrixAutoUpdate!==record.auto)return true;
    if(!record.auto)return node.matrix.elements.some((v,i)=>v!==local[i]);
    const {position:p,quaternion:q,scale:s}=node;
    return p.x!==local[0]||p.y!==local[1]||p.z!==local[2]||
      q.x!==local[3]||q.y!==local[4]||q.z!==local[5]||q.w!==local[6]||
      s.x!==local[7]||s.y!==local[8]||s.z!==local[9];
  });
}

// Four non-coplanar finite vertices are required by both physics backends.
// The tolerance is relative to the actual point extent.
export function nativeHullHasVolume(vertices){
  if(!Array.isArray(vertices)||vertices.length<12||vertices.length%3||vertices.some(v=>!Number.isFinite(v)))return false;
  const first=new THREE.Vector3(...vertices.slice(0,3)),edge=new THREE.Vector3(),delta=new THREE.Vector3();
  let length=0;
  for(let i=3;i<vertices.length;i+=3){
    delta.fromArray(vertices,i).sub(first);const d=delta.lengthSq();
    if(d>length){length=d;edge.copy(delta);}
  }
  if(length<=1e-12)return false;
  const normal=new THREE.Vector3(),cross=new THREE.Vector3();let area=0;
  for(let i=3;i<vertices.length;i+=3){
    cross.crossVectors(edge,delta.fromArray(vertices,i).sub(first));const a=cross.lengthSq();
    if(a>area){area=a;normal.copy(cross);}
  }
  if(area<=length*length*1e-12)return false;
  normal.normalize();
  for(let i=3;i<vertices.length;i+=3)if(Math.abs(normal.dot(delta.fromArray(vertices,i).sub(first)))>Math.sqrt(length)*1e-6)return true;
  return false;
}

function suggestHull(attribute,bounds,scale,box){
  if(attribute.count>4096)return null;
  const localCenter=bounds.getCenter(new THREE.Vector3()),points=[],vertices=[];
  for(let i=0;i<attribute.count;i++){
    const point=new THREE.Vector3().fromBufferAttribute(attribute,i).sub(localCenter).multiply(scale);
    points.push(point);vertices.push(...point.toArray());
  }
  if(!nativeHullHasVolume(vertices))return null;
  try{
    const hull=new ConvexHull().setFromPoints(points),extremes=new Set();
    for(const face of hull.faces){
      let edge=face.edge;
      do{extremes.add(edge.head().point);edge=edge.next;}while(edge!==face.edge);
      if(extremes.size>256)return null;
    }
    const exact=[...extremes].sort((a,b)=>a.x-b.x||a.y-b.y||a.z-b.z).flatMap(p=>p.toArray());
    if(!nativeHullHasVolume(exact)||exact.some(n=>Math.abs(n)>100))return null;
    return {shape:'convexHull',vertices:exact,translation:box.translation,rotation:box.rotation};
  }catch{return null;}
}

/** Compile bounded, object-local oriented boxes and optional shape suggestions. No body type, mass or action is inferred. */
export function analyzeNativePhysicsGeometry(root){
  if(!root?.isObject3D||root.isScene||!root.matrixAutoUpdate)throw fail('NATIVE_PHYSICS_CANDIDATE_INVALID');
  root.updateWorldMatrix(true,false);
  const rootPosition=new THREE.Vector3(),rootRotation=new THREE.Quaternion(),rootScale=new THREE.Vector3();
  root.matrixWorld.decompose(rootPosition,rootRotation,rootScale);
  if(!close(root.matrixWorld,new THREE.Matrix4().compose(rootPosition,rootRotation,identityScale)))
    throw fail('NATIVE_PHYSICS_SCALE_UNSUPPORTED');
  const inverse=root.matrixWorld.clone().invert(),colliders=[],suggestedColliders=[],suggestions=[];
  const stack=[{object:root,depth:0}];let nodes=0,vertices=0;
  while(stack.length){
    const {object,depth}=stack.pop();
    if(++nodes>MAX_NODES||depth>128)throw fail('NATIVE_PHYSICS_CANDIDATE_LIMIT');
    if(internal(object))throw fail('NATIVE_PHYSICS_INTERNAL_OBJECT');
    if(object.visible===false)continue;
    object.updateWorldMatrix(false,false);
    if(object.isMesh){
      if(object.isSkinnedMesh||object.isInstancedMesh||object.isBatchedMesh||object.morphTargetInfluences?.length||
        (Array.isArray(object.material)?object.material:[object.material]).some(m=>m?.isShaderMaterial||m?.displacementMap))
        throw fail('NATIVE_PHYSICS_DEFORMED_GEOMETRY');
      const attribute=object.geometry?.getAttribute('position');
      if(!attribute||attribute.itemSize!==3||!Number.isSafeInteger(attribute.count)||attribute.count<3)
        throw fail('NATIVE_PHYSICS_GEOMETRY_INVALID');
      vertices+=attribute.count;
      if(vertices>MAX_VERTICES||colliders.length>=MAX_COLLIDERS)throw fail('NATIVE_PHYSICS_CANDIDATE_LIMIT');
      const bounds=new THREE.Box3().setFromBufferAttribute(attribute);
      const local=new THREE.Matrix4().multiplyMatrices(inverse,object.matrixWorld);
      const position=new THREE.Vector3(),rotation=new THREE.Quaternion(),scale=new THREE.Vector3();
      local.decompose(position,rotation,scale);
      if(scale.toArray().some(n=>!Number.isFinite(n)||n<=0)||
        !close(local,new THREE.Matrix4().compose(position,rotation,scale)))throw fail('NATIVE_PHYSICS_SHEAR_UNSUPPORTED');
      const center=bounds.getCenter(new THREE.Vector3()).applyMatrix4(local);
      const half=bounds.getSize(new THREE.Vector3()).multiply(scale).multiplyScalar(.5);
      if(half.toArray().some(n=>!Number.isFinite(n)||n<1e-4||n>100)||
        center.toArray().some(n=>!Number.isFinite(n)||Math.abs(n)>100))
        throw fail('NATIVE_PHYSICS_GEOMETRY_INVALID');
      const box={shape:'box',halfExtents:half.toArray(),translation:center.toArray(),rotation:rotation.normalize().toArray()};
      colliders.push(box);
      // Use the actual vertex envelope, not a potentially stale geometry
      // constructor radius. Keep boxes as the default; recommend a cylinder
      // only for authored cylinder geometry with circular radial scaling.
      let suggested=box;
      if(object.geometry.type==='CylinderGeometry'&&Math.abs(scale.x-scale.z)<=1e-6*Math.max(scale.x,scale.z)){
        const localCenter=bounds.getCenter(new THREE.Vector3());
        let radius=0;
        for(let i=0;i<attribute.count;i++){
          radius=Math.max(radius,Math.hypot((attribute.getX(i)-localCenter.x)*scale.x,(attribute.getZ(i)-localCenter.z)*scale.z));
        }
        if(Number.isFinite(radius)&&radius>=1e-4&&radius<=100){
          suggested={shape:'cylinder',radius,halfHeight:half.y,translation:box.translation,rotation:box.rotation};
          suggestions.push({meshUuid:object.uuid,colliderIndex:colliders.length-1,shape:'cylinder',
            evidence:'vertex-envelope',physicsVerified:false});
        }
      }
      if(suggested===box&&object.geometry.type!=='BoxGeometry'){
        const hull=suggestHull(attribute,bounds,scale,box);
        if(hull){
          suggested=hull;
          suggestions.push({meshUuid:object.uuid,colliderIndex:colliders.length-1,shape:'convexHull',
            evidence:'exact-vertex-convex-envelope',physicsVerified:false,limitations:['Convex envelope may fill concave space.']});
        }
      }
      suggestedColliders.push(suggested);
    }
    // Bound queue growth as well as visited nodes.
    if(stack.length+object.children.length+nodes>MAX_NODES)throw fail('NATIVE_PHYSICS_CANDIDATE_LIMIT');
    for(let i=object.children.length-1;i>=0;i--)stack.push({object:object.children[i],depth:depth+1});
  }
  if(!colliders.length)throw fail('NATIVE_PHYSICS_GEOMETRY_EMPTY');
  return {status:'physics-candidate',objectUuid:root.uuid,colliderSource:'mesh-bounds',colliders,
    meshCount:colliders.length,vertexCount:vertices,physicsVerified:false,suggestedColliders,suggestions,
    limitations:['Conservative per-mesh oriented boxes, not exact geometry or grasp proof.',
      'Hidden meshes excluded; body type, mass, support surfaces and joints require explicit authoring.',
      'Geometry and relative transforms must stay rigid after binding.']};
}
