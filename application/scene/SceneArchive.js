// Portable ZIP transport. Content and GLB validation belong to ScenePackage.
import {Zip,ZipDeflate,ZipPassThrough,unzipSync,strToU8} from 'three/addons/libs/fflate.module.js';

const worldPath='world.json';
const assetPath=sha=>`assets/${sha}.glb`;
const assetPattern=/^assets\/([a-f0-9]{64})\.glb$/;
export const isBinarySceneInput=input=>input instanceof Uint8Array||input instanceof ArrayBuffer||input instanceof Blob;

const chunkBytes=1024*1024;
const abortIfNeeded=signal=>{if(signal?.aborted)throw new Error('SCENE_ARCHIVE_CANCELLED');};

/** Backpressured ZIP output. Assets are stored raw; metadata is compressed.
 * Only one asset and one chunk are needed by the live export path.
 */
export function createSceneArchiveWriter(writer,{maxBundleBytes},{signal}={}) {
  if(typeof writer?.write!=='function')throw new TypeError('Binary archive writer is required');
  const pending=[],seen=new Set();
  let failure,finished=false,total=0,written=0;
  const zip=new Zip((error,data,final)=>{
    if(error)failure=error;
    else if(data?.length)pending.push(data);
    if(final)finished=true;
  });
  const drain=async()=>{
    if(failure)throw failure;
    for(const chunk of pending.splice(0)){
      abortIfNeeded(signal);
      written+=chunk.length;
      if(written>maxBundleBytes)throw new Error('DOCUMENT_LIMIT');
      await writer.write(chunk);
    }
  };
  const add=async(name,bytes,compressed=false)=>{
    abortIfNeeded(signal);
    total+=bytes.length;
    if(total>maxBundleBytes)throw new Error('DOCUMENT_LIMIT');
    const stream=compressed?new ZipDeflate(name,{level:6}):new ZipPassThrough(name);
    zip.add(stream);
    for(let i=0;i<bytes.length;i+=chunkBytes){
      abortIfNeeded(signal);
      const end=Math.min(bytes.length,i+chunkBytes);
      stream.push(bytes.subarray(i,end),end===bytes.length);
      await drain();
    }
    if(!bytes.length){stream.push(bytes,true);await drain();}
  };
  return {
    async asset({sha256,bytes}){
      if(seen.has(sha256))return;
      seen.add(sha256);
      await add(assetPath(sha256),bytes);
    },
    async finish(manifest){
      await add(worldPath,strToU8(JSON.stringify(manifest)),true);
      zip.end();await drain();
      if(!finished)throw new Error('SCENE_ARCHIVE_INVALID');
      return {bytes:written,resources:seen.size};
    },
    abort(){zip.terminate();pending.length=0;}
  };
}

/** Compatibility collector for callers which explicitly need an in-memory file. */
export async function collectSceneArchive(write) {
  const chunks=[];let size=0;
  await write({async write(chunk){chunks.push(chunk);size+=chunk.length;}});
  const archive=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){archive.set(chunk,offset);offset+=chunk.length;}
  return archive;
}

export async function packSceneArchive(manifest,assets,limits) {
  return collectSceneArchive(async writer=>{
    const stream=createSceneArchiveWriter(writer,limits);
    try {
      for(const asset of assets)await stream.asset(asset);
      return await stream.finish(manifest);
    } catch(error) {stream.abort();throw error;}
  });
}

export async function unpackSceneArchive(input,{maxAssets,maxResourceBytes,maxResourceFileBytes,maxBundleBytes}) {
  const size=input instanceof Blob?input.size:input.byteLength;
  if(size>maxBundleBytes)throw new Error('DOCUMENT_LIMIT');
  const bytes=input instanceof Blob?new Uint8Array(await input.arrayBuffer()):input instanceof Uint8Array?input:new Uint8Array(input);
  const declared=new Map();let total=0,resourcesTotal=0;
  const entries=unzipSync(bytes,{filter:({name,originalSize})=>{
    if(declared.size>=maxAssets+1||declared.has(name)||(name!==worldPath&&!assetPattern.test(name)))throw new Error('SCENE_ARCHIVE_INVALID');
    if(!Number.isSafeInteger(originalSize)||originalSize<0||(total+=originalSize)>maxBundleBytes)throw new Error('DOCUMENT_LIMIT');
    if(name!==worldPath&&(originalSize>maxResourceFileBytes||(resourcesTotal+=originalSize)>maxResourceBytes))throw new Error('RESOURCE_LIMIT');
    declared.set(name,originalSize);
    return true;
  }});
  if(!Object.hasOwn(entries,worldPath)||Object.keys(entries).length!==declared.size)throw new Error('SCENE_ARCHIVE_INVALID');
  const resources=new Map();
  for(const [name,data] of Object.entries(entries)) {
    if(data.length!==declared.get(name))throw new Error('SCENE_ARCHIVE_INVALID');
    if(name!==worldPath)resources.set(assetPattern.exec(name)[1],data);
  }
  return {manifest:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(entries[worldPath])),resources};
}
