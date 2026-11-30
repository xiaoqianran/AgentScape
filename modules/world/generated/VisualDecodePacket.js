import * as THREE from 'three';
import {loadMesh} from './GeneratedMeshLoader.js';
import {preflightVisualGLB,geometryPayloadBytes,VISUAL_INPUT_LIMIT} from './VisualChunkSource.js';
import {preflightVisualPLY} from './VisualPlyPreflight.js';

const failure=code=>Object.assign(new Error(code),{code});
const validName=name=>typeof name==='string'&&/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(name)&&!['__proto__','constructor','prototype'].includes(name);
const types=new Set([Float32Array,Uint32Array,Int32Array,Uint16Array,Int16Array,Uint8Array,Int8Array]);
const numericArray=array=>ArrayBuffer.isView(array)&&types.has(array.constructor)&&array.buffer instanceof ArrayBuffer;
const vec3=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
function packAttribute(attribute){
  if(!Number.isSafeInteger(attribute.count)||attribute.count<1||!Number.isSafeInteger(attribute.itemSize)||attribute.itemSize<1||attribute.itemSize>4||
     attribute.isInstancedBufferAttribute||attribute.isFloat16BufferAttribute)throw failure('VISUAL_DECODE_ATTRIBUTE_INVALID');
  const original=attribute.isInterleavedBufferAttribute?attribute.data.array:attribute.array;
  if(!original||!numericArray(original)&&!(original instanceof Float64Array))throw failure('VISUAL_DECODE_ATTRIBUTE_INVALID');
  const Type=original instanceof Float64Array?Float32Array:original.constructor;
  let array;
  if(attribute.isInterleavedBufferAttribute){
    array=new Type(attribute.count*attribute.itemSize);
    for(let i=0;i<attribute.count;i++)for(let j=0;j<attribute.itemSize;j++)
      array[i*attribute.itemSize+j]=original[i*attribute.data.stride+attribute.offset+j];
  }else if(Type!==original.constructor)array=Type.from(original);
  else array=original.byteOffset===0&&original.byteLength===original.buffer.byteLength?original:original.slice();
  if(array.length!==attribute.count*attribute.itemSize||!array.every(Number.isFinite))throw failure('VISUAL_DECODE_ATTRIBUTE_INVALID');
  return {array,itemSize:attribute.itemSize,normalized:Boolean(attribute.normalized)};
}

export async function decodeVisualPacket(source,coordinateSystem,metersPerUnit,maxGeometryBytes,signal){
  if(!Number.isSafeInteger(maxGeometryBytes)||maxGeometryBytes<1||maxGeometryBytes>64*1024*1024||
    !(source?.data instanceof Uint8Array)||!source.data.length||source.data.length>VISUAL_INPUT_LIMIT)throw failure('VISUAL_CHUNK_DECODE_LIMIT');
  signal?.throwIfAborted();
  if(source.format==='glb')preflightVisualGLB(source.data,maxGeometryBytes);
  else if(source.format==='ply')preflightVisualPLY(source.data,maxGeometryBytes);
  else throw failure('VISUAL_CHUNK_FORMAT_UNSUPPORTED');
  const geometry=await loadMesh(source,coordinateSystem,metersPerUnit);
  try{
    signal?.throwIfAborted();
    if(geometryPayloadBytes(geometry)>maxGeometryBytes*2)throw failure('VISUAL_CHUNK_DECODE_LIMIT');
    const attributes=Object.entries(geometry.attributes).map(([name,attribute])=>({name,...packAttribute(attribute)}));
    const position=attributes.find(a=>a.name==='position'),count=position?.array.length/3;
    if(!position||position.itemSize!==3||count<3)throw failure('VISUAL_DECODE_ATTRIBUTE_INVALID');
    const index=geometry.index?packAttribute(geometry.index):null;
    if(index&&!index.array.every(v=>Number.isInteger(v)&&v>=0&&v<count))throw failure('VISUAL_DECODE_INDEX_INVALID');
    geometry.computeBoundingBox();geometry.computeBoundingSphere();
    const packet={attributes,index,bounds:{min:geometry.boundingBox.min.toArray(),max:geometry.boundingBox.max.toArray(),
      center:geometry.boundingSphere.center.toArray(),radius:geometry.boundingSphere.radius}};
    validateVisualPacket(packet,maxGeometryBytes);
    return packet;
  }finally{geometry.dispose();}
}

// Trust no array lengths or buffer accounting across the worker boundary.
// Per-vertex numeric/index scans and bounding-volume computation were done
// in the trusted producer; hydration only creates BufferAttribute wrappers.
export function validateVisualPacket(packet,maxGeometryBytes){
  const {attributes,index,bounds}=packet||{};
  if(!Array.isArray(attributes)||!attributes.length||attributes.length>32||!bounds||!vec3(bounds.min)||!vec3(bounds.max)||
    !vec3(bounds.center)||!Number.isFinite(bounds.radius)||bounds.radius<0||bounds.min.some((v,i)=>v>bounds.max[i]))throw failure('VISUAL_DECODE_PACKET_INVALID');
  const names=new Set(),buffers=new Set();let bytes=0,count;
  const position=attributes.find(a=>a?.name==='position');
  if(!position||position.itemSize!==3||!numericArray(position.array)||position.array.length%3)throw failure('VISUAL_DECODE_PACKET_INVALID');
  count=position.array.length/3;
  if(count<3)throw failure('VISUAL_DECODE_PACKET_INVALID');
  function validate(attribute){
    if(!numericArray(attribute?.array)||!Number.isSafeInteger(attribute.itemSize)||attribute.itemSize<1||attribute.itemSize>4||
      typeof attribute.normalized!=='boolean'||attribute.array.byteOffset!==0||attribute.array.byteLength!==attribute.array.buffer.byteLength)
      throw failure('VISUAL_DECODE_PACKET_INVALID');
    if(!buffers.has(attribute.array.buffer)){buffers.add(attribute.array.buffer);bytes+=attribute.array.byteLength;}
    if(bytes>maxGeometryBytes)throw failure('VISUAL_CHUNK_DECODE_LIMIT');
  }
  for(const attr of attributes){
    if(!validName(attr?.name)||names.has(attr.name))throw failure('VISUAL_DECODE_PACKET_INVALID');
    names.add(attr.name);validate(attr);
    if(attr.array.length!==count*attr.itemSize)throw failure('VISUAL_DECODE_PACKET_INVALID');
  }
  if(index){
    validate(index);
    if(index.itemSize!==1||index.normalized||![Uint8Array,Uint16Array,Uint32Array].includes(index.array.constructor)||
      index.array.length<3||index.array.length%3)throw failure('VISUAL_DECODE_INDEX_INVALID');
  }else if(count%3)throw failure('VISUAL_DECODE_INDEX_INVALID');
  return [...buffers];
}

export function hydrateVisualPacket(packet,maxGeometryBytes){
  validateVisualPacket(packet,maxGeometryBytes);
  const geometry=new THREE.BufferGeometry();
  try{
    for(const {name,array,itemSize,normalized} of packet.attributes)geometry.setAttribute(name,new THREE.BufferAttribute(array,itemSize,normalized));
    if(packet.index)geometry.setIndex(new THREE.BufferAttribute(packet.index.array,1));
    const {min,max,center,radius}=packet.bounds;
    geometry.boundingBox=new THREE.Box3(new THREE.Vector3(...min),new THREE.Vector3(...max));
    geometry.boundingSphere=new THREE.Sphere(new THREE.Vector3(...center),radius);
    return geometry;
  }catch(error){geometry.dispose();throw error;}
}
