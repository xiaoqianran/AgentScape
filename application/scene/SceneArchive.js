// Portable ZIP transport. Content and GLB validation belong to ScenePackage.
import {zipSync,unzipSync,strToU8} from 'three/addons/libs/fflate.module.js';

const worldPath='world.json';
const assetPath=sha=>`assets/${sha}.glb`;
const assetPattern=/^assets\/([a-f0-9]{64})\.glb$/;
export const isBinarySceneInput=input=>input instanceof Uint8Array||input instanceof ArrayBuffer||input instanceof Blob;

export function packSceneArchive(manifest,assets,{maxBundleBytes}) {
  const metadata=strToU8(JSON.stringify(manifest));
  const entries={[worldPath]:[metadata,{level:6}]};
  let total=metadata.length;
  for(const {sha256,bytes} of assets) {
    const path=assetPath(sha256);
    if(Object.hasOwn(entries,path))continue;
    entries[path]=[bytes,{level:0}]; // GLB images are typically already compressed.
    total+=bytes.length;
  }
  if(total>maxBundleBytes)throw new Error('DOCUMENT_LIMIT');
  const archive=zipSync(entries);
  if(archive.length>maxBundleBytes)throw new Error('DOCUMENT_LIMIT');
  return archive;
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
