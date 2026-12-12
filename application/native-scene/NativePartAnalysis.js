import {Box3,Vector3} from 'three';
import {resolveNode} from './NativeSceneInspection.js';
import {inferCarryCapability} from '../../modules/world/runtime/interaction/CarryCapability.js';

const fail=code=>Object.assign(new Error(code),{code});

// Weld exact duplicate positions across UV seams, then connect triangles by shared edges.
// This yields geometric islands, not a claim about functional part identity.
export function segmentNativeMesh(mesh){
  const g=mesh?.geometry,p=g?.attributes?.position,index=g?.index;
  if(!mesh?.isMesh||mesh.isInstancedMesh||mesh.isSkinnedMesh||mesh.isBatchedMesh||
    !p||p.itemSize!==3||p.isGLBufferAttribute||g.morphAttributes?.position?.length)
    throw fail('NATIVE_SEGMENT_UNSUPPORTED');
  const count=index?.count??p.count;
  if(!count||count%3||count>300000||p.count>200000)throw fail('NATIVE_SEGMENT_BUDGET');
  const ids=new Map(),edges=new Map(),points=[],parent=new Int32Array(count/3);
  const root=i=>{
    while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}
    return i;
  };
  function vertex(i){
    const j=index?index.getX(i):i;
    if(!Number.isInteger(j)||j<0||j>=p.count)throw fail('NATIVE_SEGMENT_INDEX_INVALID');
    const v=new Vector3().fromBufferAttribute(p,j);
    if(!v.toArray().every(Number.isFinite))throw fail('NATIVE_SEGMENT_VERTEX_INVALID');
    const key=v.toArray().join(',');
    if(!ids.has(key))ids.set(key,ids.size);
    points.push(v);
    return ids.get(key);
  }
  for(let i=0;i<count;i+=3){
    const t=i/3;parent[t]=t;
    const face=[vertex(i),vertex(i+1),vertex(i+2)];
    for(let k=0;k<3;k++){
      const a=face[k],b=face[(k+1)%3];
      if(a===b)continue;
      const key=Math.min(a,b)*200001+Math.max(a,b);
      if(edges.has(key))parent[root(t)]=root(edges.get(key));
      else edges.set(key,t);
    }
  }
  const parts=new Map();
  for(let t=0;t<parent.length;t++){
    const id=root(t);
    if(!parts.has(id)){
      if(parts.size>=256)throw fail('NATIVE_SEGMENT_PART_LIMIT');
      parts.set(id,{bounds:new Box3(),triangles:[]});
    }
    const part=parts.get(id);part.triangles.push(t);
    for(let k=0;k<3;k++)part.bounds.expandByPoint(points[t*3+k]);
  }
  return [...parts.values()].sort((a,b)=>b.triangles.length-a.triangles.length);
}

function joints(box,category){
  const size=box.getSize(new Vector3()),center=box.getCenter(new Vector3());
  const thin=size.x<size.z?'x':'z',wide=thin==='x'?'z':'x';
  if(category==='drawer')return [-1,1].map(sign=>({type:'prismatic',
    axis:[thin==='x'?sign:0,0,thin==='z'?sign:0],executable:false}));
  if(!['door','cabinet','refrigerator'].includes(category)||size[thin]>.25*Math.min(size[wide],size.y))return [];
  return [box.min,box.max].map(edge=>{
    const anchor=center.clone();anchor[wide]=edge[wide];
    return {type:'revolute',axis:[0,1,0],childAnchor:anchor.toArray(),executable:false};
  });
}

export function analyzeNativeParts(native,semantics,{nodePath,objectUuid,proposedMass}={}){
  if(!nodePath||!objectUuid)throw fail('SEMANTIC_TARGET_REQUIRED');
  if(proposedMass!==undefined&&(!Number.isFinite(proposedMass)||proposedMass<=0))throw fail('NATIVE_MASS_INVALID');
  const {node}=resolveNode(native.scene,nodePath,objectUuid);
  const item=semantics.scan({nodePath,objectUuid}).items[0];
  if(!item)throw fail('SEMANTIC_NODE_UNAVAILABLE');
  const parts=segmentNativeMesh(node);
  let carry;
  try{
    if(!native.analyzePhysics)throw fail('NATIVE_PHYSICS_CANDIDATE_UNAVAILABLE');
    const {colliders}=native.analyzePhysics(node);
    carry=inferCarryCapability({physics:{body:'dynamic',mass:proposedMass,colliders}});
  }catch(error){carry={eligible:false,reason:error.code||'NATIVE_PHYSICS_CANDIDATE_FAILED'};}
  return {status:'part-candidates',nodePath,objectUuid,space:'mesh-local',source:'shared-edge',
    executable:false,physicsVerified:false,carryPreview:{...carry,proposedMass,assumedBody:'dynamic'},
    partCount:parts.length,truncated:parts.length>32,
    parts:parts.slice(0,32).map(({bounds,triangles},id)=>({id,triangles:triangles.length,
      min:bounds.min.toArray(),max:bounds.max.toArray(),jointCandidates:joints(bounds,item.category)}))};
}
