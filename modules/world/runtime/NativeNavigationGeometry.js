import { rotateVector } from './ObjectTransform.js';

const fail=code=>Object.assign(new Error(code),{code});
const unit=[0,0,0,1],origin=[0,0,0];

// Recast needs only indexed triangles. Curved colliders use a bounded profile
// revolved around the local Y axis, with outward-facing winding.
function curvedTriangles({shape,radius:r,halfHeight:h}){
  if(!Number.isFinite(r)||r<=0||!Number.isFinite(h)||h<0)throw fail('NATIVE_NAVIGATION_GEOMETRY_INVALID');
  const cylinder=shape==='cylinder',segments=cylinder?24:16;
  const rows=cylinder?[[r,h],[r,-h]]:[
    ...Array.from({length:9},(_,i)=>[r*Math.sin(i*Math.PI/16),h+r*Math.cos(i*Math.PI/16)]),
    ...Array.from({length:9},(_,i)=>[r*Math.cos(i*Math.PI/16),-h-r*Math.sin(i*Math.PI/16)])
  ];
  const vertices=[],indices=[];
  for(const [radius,y] of rows)for(let i=0;i<segments;i++){
    const angle=i*2*Math.PI/segments;
    vertices.push(radius*Math.sin(angle),y,radius*Math.cos(angle));
  }
  for(let row=0;row<rows.length-1;row++)for(let i=0;i<segments;i++){
    const a=row*segments+i,d=row*segments+(i+1)%segments,b=a+segments,c=d+segments;
    if(rows[row][0]>1e-10)indices.push(a,b,d);
    if(rows[row+1][0]>1e-10)indices.push(b,c,d);
  }
  if(cylinder){
    const top=vertices.length/3,bottom=top+1;
    vertices.push(0,h,0,0,-h,0);
    for(let i=0;i<segments;i++){
      const next=(i+1)%segments;
      indices.push(top,i,next,bottom,next+segments,i+segments);
    }
  }
  return {vertices,indices};
}

async function colliderMesh(spec){
  const THREE=await import('three');
  if(spec.shape==='convexHull'){
    if(!Array.isArray(spec.vertices)||spec.vertices.length%3||spec.vertices.length<12||spec.vertices.length>60000)
      throw fail('NATIVE_NAVIGATION_GEOMETRY_INVALID');
    const points=[];
    for(let i=0;i<spec.vertices.length;i+=3)points.push(new THREE.Vector3(...spec.vertices.slice(i,i+3)));
    const {ConvexGeometry}=await import('three/addons/geometries/ConvexGeometry.js');
    return new ConvexGeometry(points);
  }
  throw fail('NATIVE_NAVIGATION_COLLIDER_UNSUPPORTED');
}

/** Exact registered box/trimesh inputs; curved primitives are tessellated.
 * No host-render geometry or ObjectStore identity is created or changed.
 */
export async function nativeColliderNavigationInputs(colliders,bodyPose={position:origin,rotation:unit},budget={triangles:0,vertices:0,colliders:0}){
  if(!Array.isArray(colliders))throw fail('NATIVE_NAVIGATION_GEOMETRY_INVALID');
  const scale=bodyPose.scale ?? 1;
  const result=[];
  for(const spec of colliders){
    if(++budget.colliders>2048)throw fail('NATIVE_NAVIGATION_BUILD_LIMIT');
    if(!spec||typeof spec!=='object')throw fail('NATIVE_NAVIGATION_GEOMETRY_INVALID');
    const translation=spec.translation||origin, rotation=spec.rotation||unit;
    let geometry=null;
    try{
      let source=spec.vertices, sourceIndices=spec.indices;
      if(spec.shape==='box'){
        const [x,y,z]=spec.halfExtents;
        source=[-x,-y,-z,x,-y,-z,x,-y,z,-x,-y,z,-x,y,-z,x,y,-z,x,y,z,-x,y,z];
        sourceIndices=[0,1,2,0,2,3,4,7,6,4,6,5,0,4,5,0,5,1,3,2,6,3,6,7,0,3,7,0,7,4,1,5,6,1,6,2];
      } else if(spec.shape==='cylinder'||spec.shape==='capsule'){
        ({vertices:source,indices:sourceIndices}=curvedTriangles(spec));
      } else if(spec.shape!=='trimesh'){
        geometry=await colliderMesh(spec);
        const attribute=geometry.getAttribute('position');
        source=attribute.array;
        sourceIndices=geometry.getIndex()?.array||Uint32Array.from({length:attribute.count},(_,i)=>i);
      }
      if(!source||!sourceIndices||source.length%3||sourceIndices.length%3||source.length<9||
         source.length>600000||sourceIndices.length>300000)throw fail('NATIVE_NAVIGATION_GEOMETRY_INVALID');
      budget.triangles+=sourceIndices.length/3;budget.vertices+=source.length/3;
      if(budget.triangles>200000||budget.vertices>400000)throw fail('NATIVE_NAVIGATION_BUILD_LIMIT');
      const positions=new Float32Array(source.length),indices=new Uint32Array(sourceIndices.length);
      for(let i=0;i<source.length;i+=3){
        const local=rotateVector([source[i],source[i+1],source[i+2]],rotation).map((v,j)=>(v+translation[j])*scale);
        const world=rotateVector(local,bodyPose.rotation).map((v,j)=>v+bodyPose.position[j]);
        if(!world.every(Number.isFinite))throw fail('NATIVE_NAVIGATION_GEOMETRY_INVALID');
        positions.set(world,i);
      }
      for(let i=0;i<sourceIndices.length;i++){
        const index=sourceIndices[i];
        if(!Number.isSafeInteger(index)||index<0||index>=source.length/3)throw fail('NATIVE_NAVIGATION_GEOMETRY_INVALID');
        indices[i]=index;
      }
      result.push({positions,indices});
    }finally{geometry?.dispose();}
  }
  return result;
}

export async function nativeFixedNavigationInputs(physics,budget={triangles:0,vertices:0,colliders:0}){
  const inputs=[];
  for(const entry of physics?.entries?.values?.()||[]){
    if(!entry.nativeNavigation||entry.rootSpec?.body!=='fixed')continue;
    const pose=physics.backend.bodyPose(entry.body);
    if(!pose)throw fail('NATIVE_NAVIGATION_BODY_UNAVAILABLE');
    inputs.push(...await nativeColliderNavigationInputs(entry.rootSpec.colliders,pose,budget));
  }
  return inputs;
}

/** Bound native build inputs before the WASM tile generator allocates a grid. */
export function validateNativeNavigationInputs(inputs){
  let triangles=0,vertices=0,minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(const {positions,indices} of inputs){
    triangles+=indices.length/3;vertices+=positions.length/3;
    if(triangles>200000||vertices>400000)throw fail('NATIVE_NAVIGATION_BUILD_LIMIT');
    for(let i=0;i<positions.length;i+=3){
      const x=positions[i],y=positions[i+1],z=positions[i+2];
      if(![x,y,z].every(Number.isFinite)||Math.max(Math.abs(x),Math.abs(y),Math.abs(z))>10000)
        throw fail('NATIVE_NAVIGATION_GEOMETRY_INVALID');
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);
    }
  }
  if(maxX-minX>256||maxZ-minZ>256)throw fail('NATIVE_NAVIGATION_EXTENT_LIMIT');
}
