import * as THREE from 'three';
import {generatedWorldTransformMatrix} from './GeneratedWorldCoordinates.js';
import {readVisualChunkBytes,validateVisualSource} from './VisualChunkSource.js';

const fail=code=>{throw Object.assign(new Error(code),{code});};
const positive=v=>Number.isSafeInteger(v)&&v>0;
const finiteArray=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite);
const MAX_JSON=4*1024*1024,MAX_NODES=16384,MAX_DEPTH=16,MAX_CHILDREN=16,LOCAL_LIMIT=1000000;
const nonnegative=v=>Number.isFinite(v)&&v>=0;
const identity=()=>new THREE.Matrix4();
function localTransform(value){
  if(value==null)return identity();
  if(!finiteArray(value,16)||value[3]!==0||value[7]!==0||value[11]!==0||value[15]!==1)fail('TILESET_TRANSFORM_INVALID');
  const m=new THREE.Matrix4().fromArray(value);
  if(!Number.isFinite(m.determinant())||m.determinant()<=1e-12)fail('TILESET_TRANSFORM_INVALID');
  return m;
}
// Conservative upper bound of the largest singular value, including shear.
function scaleBound(m){
  const e=m.elements,a=[0,4,8].map(i=>[e[i],e[i+1],e[i+2]]);
  return Math.sqrt(Math.max(...a.map(v=>a.reduce((sum,u)=>sum+Math.abs(v.reduce((n,x,i)=>n+x*u[i],0)),0))));
}
function boundingBox(volume,m){
  if(!volume||volume.region!=null||volume.extensions||Number(volume.box!=null)+Number(volume.sphere!=null)!==1)fail('TILESET_BOUNDING_VOLUME_UNSUPPORTED');
  const box=new THREE.Box3();
  if(finiteArray(volume.box,12)){
    const b=volume.box,center=new THREE.Vector3(...b.slice(0,3)),axes=[3,6,9].map(i=>new THREE.Vector3(...b.slice(i,i+3)));
    if(axes.some(v=>v.lengthSq()===0))fail('TILESET_BOUNDING_VOLUME_INVALID');
    for(const x of [-1,1])for(const y of [-1,1])for(const z of [-1,1])
      box.expandByPoint(center.clone().addScaledVector(axes[0],x).addScaledVector(axes[1],y).addScaledVector(axes[2],z).applyMatrix4(m));
  }else if(finiteArray(volume.sphere,4)&&volume.sphere[3]>0){
    const center=new THREE.Vector3(...volume.sphere.slice(0,3)).applyMatrix4(m);
    const radius=volume.sphere[3]*scaleBound(m);
    const extent=new THREE.Vector3(radius,radius,radius);
    box.set(center.clone().sub(extent),center.clone().add(extent));
  }else fail('TILESET_BOUNDING_VOLUME_INVALID');
  const bounds={min:box.min.toArray(),max:box.max.toArray()};
  if([...bounds.min,...bounds.max].some(v=>!Number.isFinite(v)||Math.abs(v)>LOCAL_LIMIT))fail('TILESET_LOCAL_COORDINATES_REQUIRED');
  return bounds;
}
function contentSource(content,baseUrl,requireIntegrity,maxInputBytes,packed){
  if(!content||typeof content.uri!=='string'||!content.uri||content.extensions||content.boundingVolume||content.url)
    fail('TILESET_CONTENT_UNSUPPORTED');
  let url;
  try{url=new URL(content.uri,baseUrl);}catch{fail('TILESET_CONTENT_URI_INVALID');}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.hash||!url.pathname.toLowerCase().endsWith('.glb'))
    fail('TILESET_CONTENT_UNSUPPORTED');
  // Optional AgentScape integrity metadata in standard glTF/3D Tiles extras.
  const extras=content.extras??{};
  const source={url:url.href,format:'glb',...(extras.bytes!=null?{bytes:extras.bytes}:{}),...(extras.sha256!=null?{sha256:extras.sha256}:{})};
  if(extras.packedOffset!=null){
    if(!packed)fail('VISUAL_PACK_INVALID');
    source.packed={...packed,offset:extras.packedOffset};
  }
  validateVisualSource(source,{requireIntegrity,maxInputBytes});
  return source;
}

// Strict explicit local 3D Tiles 1.1 profile: one geometry-only GLB content
// on every node, inherited REPLACE refinement, box/sphere volumes. No ECEF,
// implicit/external hierarchy, legacy binary tile formats or ADD semantics.
export function normalizeVisualTileset(document,{baseUrl,requireIntegrity=false,maxInputBytes=32*1024*1024}={}){
  if(document?.asset?.version!=='1.1'||!document.root||!nonnegative(document.geometricError)||
    document.extensionsRequired?.length||document.extensions||!positive(maxInputBytes)||maxInputBytes>32*1024*1024)
    fail('TILESET_PROFILE_UNSUPPORTED');
  // 3D Tiles local Cartesian coordinates are z-up and geometric error is
  // measured in meters. The base collision artifact has its own units.
  let packed=null;
  const pack=document.extras?.agentscapePackedGLB;
  if(pack!=null){
    let url;try{url=new URL(pack.uri,baseUrl);}catch{fail('VISUAL_PACK_INVALID');}
    if(typeof pack.uri!=='string'||url.origin!==new URL(baseUrl).origin)fail('VISUAL_PACK_INVALID');
    packed={version:pack.version,url:url.href,sha256:pack.sha256,byteLength:pack.byteLength,etag:pack.etag};
    validateVisualSource({url:url.href,bytes:1,sha256:pack.sha256,packed:{...packed,offset:0}},{maxInputBytes});
  }
  const world=generatedWorldTransformMatrix('z-up',1);
  const gltfUp=new THREE.Matrix4().makeRotationX(Math.PI/2);
  const tiles=[],nodes=[],seen=new WeakSet();
  function visit(tile,parent,id,depth,inherited){
    if(!tile||typeof tile!=='object'||seen.has(tile)||depth>MAX_DEPTH||nodes.length>=MAX_NODES||
      tile.implicitTiling||tile.contents||tile.extensions||tile.viewerRequestVolume||!nonnegative(tile.geometricError))
      fail('TILESET_HIERARCHY_INVALID');
    seen.add(tile);
    const refine=tile.refine??inherited;
    if(refine!=='REPLACE')fail('TILESET_REFINEMENT_UNSUPPORTED');
    const cumulative=parent.clone().multiply(localTransform(tile.transform));
    const runtime=world.clone().multiply(cumulative);
    const bounds=boundingBox(tile.boundingVolume,runtime);
    const matrix=runtime.clone().multiply(gltfUp).toArray();
    const error=tile.geometricError*scaleBound(runtime);
    if(!Number.isFinite(error)||error>LOCAL_LIMIT)fail('TILESET_GEOMETRIC_ERROR_INVALID');
    const source=contentSource(tile.content,baseUrl,requireIntegrity,maxInputBytes,packed);
    const children=tile.children??[];
    if(!Array.isArray(children)||children.length>MAX_CHILDREN||children.length&&tile.geometricError===0)fail('TILESET_HIERARCHY_INVALID');
    const node={id,error,children:[]};nodes.push(node);
    tiles.push({id,bounds,source,matrix});
    node.children=children.map((child,i)=>visit(child,cumulative,id+'.'+i,depth+1,refine));
    return node;
  }
  const root=visit(document.root,identity(),'tile',0,document.root.refine);
  return {tiles,hierarchy:root};
}

export async function readVisualTileset(source,options={}){
  // Bounded, streamed JSON fetch with the same cancellation/integrity
  // contract as visual content, before allocating the hierarchy.
  const data=await readVisualChunkBytes(source,{maxInputBytes:MAX_JSON,signal:options.signal,requireIntegrity:options.requireIntegrity??false});
  let document;
  try{document=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));}catch{fail('TILESET_JSON_INVALID');}
  return normalizeVisualTileset(document,options);
}
