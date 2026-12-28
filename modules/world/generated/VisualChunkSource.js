import { assertEmbeddedGLB } from '../../../foundation/EmbeddedGLB.js';
import { readPackedVisualRange,validatePackedVisualRange } from './PackedVisualRange.js';

export const VISUAL_INPUT_LIMIT=32*1024*1024;
const error=code=>Object.assign(new Error(code),{code});
const positive=v=>Number.isSafeInteger(v)&&v>0;

export function validateVisualSource(source,{requireIntegrity=false,maxInputBytes=VISUAL_INPUT_LIMIT}={}){
  const size=source.byteLength??source.bytes;
  if(size!=null&&(!positive(size)||size>maxInputBytes))throw error('VISUAL_CHUNK_INPUT_LIMIT');
  if(source.byteLength!=null&&source.bytes!=null&&source.byteLength!==source.bytes)throw error('VISUAL_CHUNK_LENGTH_MISMATCH');
  if(source.sha256!=null&&!/^[a-f0-9]{64}$/.test(source.sha256))throw error('VISUAL_CHUNK_HASH_INVALID');
  if(requireIntegrity&&(size==null||source.sha256==null))throw error('VISUAL_CHUNK_INTEGRITY_REQUIRED');
  if(source.packed!=null){
    if(source.data||typeof source.url!=='string')throw error('VISUAL_PACK_INVALID');
    validatePackedVisualRange(source.packed,size,source.sha256);
  }
  return {size,sha256:source.sha256};
}

// Never fall back to an unbounded response.arrayBuffer(). Cancel every rejected
// response, including an advertised length above the permitted input budget.
export async function readVisualChunkBytes(source,{signal,maxInputBytes=VISUAL_INPUT_LIMIT,requireIntegrity=false,timeoutMs=30000}={}){
  if(!positive(maxInputBytes)||maxInputBytes>VISUAL_INPUT_LIMIT||!positive(timeoutMs)||timeoutMs>120000)
    throw error('VISUAL_CHUNK_INPUT_LIMIT');
  const {size,sha256}=validateVisualSource(source,{requireIntegrity,maxInputBytes});
  const deadline=AbortSignal.timeout(timeoutMs);
  const combined=signal?AbortSignal.any([signal,deadline]):deadline;
  combined.throwIfAborted();
  const limit=size??maxInputBytes;
  if(source.packed){
    try{
      const bytes=await readPackedVisualRange(source.packed,size,combined);
      await verifyVisualBytes(bytes,size,sha256,combined);
      return bytes;
    }catch(error){
      combined.throwIfAborted();
      // A server without correct Range/ETag/CORS support must not force the
      // whole pack into memory. Preserve the portable per-tile GLB path.
    }
  }
  let bytes;
  if(source.data){
    if(!(source.data instanceof Uint8Array)||source.data.byteLength>limit)throw error('VISUAL_CHUNK_INPUT_LIMIT');
    bytes=new Uint8Array(source.data);
  }else{
    let response,reader,complete=false;
    const cancel=()=>{try{void Promise.resolve(reader?reader.cancel():response?.body?.cancel()).catch(()=>{});}catch{/* already closed */}};
    try{
      response=await fetch(source.url,{signal:combined});
      combined.throwIfAborted();
      if(!response.ok)throw error('VISUAL_CHUNK_HTTP_'+response.status);
      const declared=response.headers?.get('content-length');
      const encoding=response.headers?.get('content-encoding');
      let expected=size;
      if(declared!=null&&(!encoding||encoding.toLowerCase()==='identity')){
        if(!/^\d+$/.test(declared)||!Number.isSafeInteger(Number(declared)))throw error('VISUAL_CHUNK_LENGTH_INVALID');
        if(Number(declared)>limit)throw error('VISUAL_CHUNK_INPUT_LIMIT');
        if(size!=null&&Number(declared)!==size)throw error('VISUAL_CHUNK_LENGTH_MISMATCH');
        expected??=Number(declared);
      }
      if(!response.body?.getReader)throw error('VISUAL_CHUNK_STREAM_REQUIRED');
      reader=response.body.getReader();
      combined.addEventListener('abort',cancel,{once:true});
      // With a manifest length (or unencoded HTTP length), fill the final
      // buffer directly instead of retaining every network chunk and then
      // allocating a second payload. The unknown-length path stays bounded.
      if(expected!=null)bytes=new Uint8Array(expected);
      const chunks=[];let total=0,count=0;
      while(true){
        combined.throwIfAborted();
        const {done,value}=await reader.read();
        combined.throwIfAborted();
        if(done)break;
        if(!(value instanceof Uint8Array)||++count>65536)throw error('VISUAL_CHUNK_STREAM_INVALID');
        const next=total+value.byteLength;
        if(next>limit)throw error('VISUAL_CHUNK_INPUT_LIMIT');
        if(expected!=null){
          if(next>expected)throw error('VISUAL_CHUNK_LENGTH_MISMATCH');
          bytes.set(value,total);
        }else chunks.push(value);
        total=next;
      }
      if(expected!=null&&total!==expected)throw error('VISUAL_CHUNK_LENGTH_MISMATCH');
      if(expected==null){
        bytes=new Uint8Array(total);
        let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
      }
      complete=true;
    }finally{
      combined.removeEventListener('abort',cancel);
      if(!complete)cancel();
      reader?.releaseLock();
    }
  }
  await verifyVisualBytes(bytes,size,sha256,combined);
  return bytes;
}

async function verifyVisualBytes(bytes,size,sha256,combined){
  if(!bytes.byteLength||size!=null&&bytes.byteLength!==size)throw error('VISUAL_CHUNK_LENGTH_MISMATCH');
  if(sha256){
    const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    if(actual!==sha256)throw error('VISUAL_CHUNK_HASH_MISMATCH');
  }
  combined.throwIfAborted();
}

const components={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT2:4,MAT3:9,MAT4:16};
const sizes={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4};

// Static, geometry-only tile format: no externally referenced or ignored
// texture data, skinning, morphs, or instancing amplification. Bound decoded
// Meshopt buffer views and flattened geometry before invoking GLTFLoader.
export function preflightVisualGLB(bytes,maxGeometryBytes){
  const doc=assertEmbeddedGLB(bytes);
  if(doc.images?.length||doc.textures?.length||doc.skins?.length||doc.animations?.length||
     doc.nodes?.some(n=>n.skin!=null||n.extensions?.EXT_mesh_gpu_instancing))
    throw error('VISUAL_CHUNK_STATIC_GEOMETRY_REQUIRED');
  const allowed=new Set(['EXT_meshopt_compression','KHR_mesh_quantization','KHR_materials_unlit']);
  if((doc.extensionsRequired??[]).some(x=>!allowed.has(x)))throw error('VISUAL_CHUNK_EXTENSION_UNSUPPORTED');
  const nodes=doc.nodes??[],scenes=doc.scenes??[];
  const childNodes=new Set(nodes.flatMap(node=>node.children??[]));
  if(scenes.length>16||scenes.some(scene=>{
    const roots=scene.nodes??[];
    return !Array.isArray(roots)||new Set(roots).size!==roots.length||roots.some(id=>!Number.isInteger(id)||!nodes[id]||childNodes.has(id));
  }))throw error('VISUAL_CHUNK_NODE_INVALID');
  let decoded=0;
  for(const view of doc.bufferViews??[]){
    const compressed=view.extensions?.EXT_meshopt_compression;
    const length=compressed?compressed.count*compressed.byteStride:view.byteLength;
    if(!positive(length)||!positive(view.byteLength)||compressed&&length!==view.byteLength)throw error('VISUAL_CHUNK_DECODE_LIMIT');
    decoded+=length;
    if(decoded>maxGeometryBytes)throw error('VISUAL_CHUNK_DECODE_LIMIT');
    if(compressed){
      const {count,byteStride,buffer,byteOffset=0,byteLength,mode,filter='NONE'}=compressed;
      const source=doc.buffers?.[buffer];
      if(!positive(count)||!positive(byteStride)||byteStride>256||!Number.isInteger(buffer)||buffer!==0||
         !Number.isSafeInteger(byteOffset)||byteOffset<0||!positive(byteLength)||!source||
         byteOffset+byteLength>source.byteLength||byteOffset+byteLength>bytes.byteLength||
         !['ATTRIBUTES','TRIANGLES','INDICES'].includes(mode)||
         !['NONE','OCTAHEDRAL','QUATERNION','EXPONENTIAL','COLOR'].includes(filter))
        throw error('VISUAL_CHUNK_MESHOPT_INVALID');
      if(mode==='ATTRIBUTES'&&byteStride%4||mode!=='ATTRIBUTES'&&![2,4].includes(byteStride))
        throw error('VISUAL_CHUNK_MESHOPT_INVALID');
    }
  }
  let accessors=0;
  for(const a of doc.accessors??[]){
    if(!positive(a.count)||!components[a.type]||!sizes[a.componentType])throw error('VISUAL_CHUNK_ACCESSOR_INVALID');
    accessors+=a.count*components[a.type]*Math.max(4,sizes[a.componentType]);
    if(accessors>maxGeometryBytes)throw error('VISUAL_CHUNK_DECODE_LIMIT');
  }
  // Each node may refer to the same mesh: count every clone, not just the
  // source buffers. Include a generated normal attribute and 32-bit indices.
  let flattened=0;
  for(const node of doc.nodes??[]){
    if(node.mesh==null)continue;
    const mesh=doc.meshes?.[node.mesh];
    if(!mesh?.primitives?.length)throw error('VISUAL_CHUNK_ACCESSOR_INVALID');
    for(const primitive of mesh.primitives){
      if((primitive.mode??4)!==4||primitive.targets?.length)throw error('VISUAL_CHUNK_STATIC_GEOMETRY_REQUIRED');
      const positions=doc.accessors?.[primitive.attributes?.POSITION];
      if(positions?.type!=='VEC3')throw error('VISUAL_CHUNK_ACCESSOR_INVALID');
      for(const index of Object.values(primitive.attributes)){
        const a=doc.accessors?.[index];
        if(!a||a.count!==positions.count)throw error('VISUAL_CHUNK_ACCESSOR_INVALID');
        flattened+=a.count*components[a.type]*4;
      }
      if(primitive.attributes.NORMAL==null)flattened+=positions.count*12;
      const indices=primitive.indices==null?null:doc.accessors?.[primitive.indices];
      if(primitive.indices!=null&&indices?.type!=='SCALAR')throw error('VISUAL_CHUNK_ACCESSOR_INVALID');
      if(indices)flattened+=indices.count*4;
      if(flattened>maxGeometryBytes)throw error('VISUAL_CHUNK_DECODE_LIMIT');
    }
  }
  if(!flattened)throw error('VISUAL_CHUNK_STATIC_GEOMETRY_REQUIRED');
}

export function geometryPayloadBytes(geometry){
  const arrays=new Set();let bytes=0;
  for(const attribute of [...Object.values(geometry.attributes),geometry.index]){
    const array=attribute?.isInterleavedBufferAttribute?attribute.data.array:attribute?.array;
    if(array&&!arrays.has(array.buffer)){arrays.add(array.buffer);bytes+=array.buffer.byteLength;}
  }
  return bytes*2; // CPU + nominal GPU copies, not driver allocation.
}
