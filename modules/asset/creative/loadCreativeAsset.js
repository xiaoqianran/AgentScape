import { creativeAssetEntries } from './assetEntries.js';
import { assetDigest, assertEmbeddedGLB } from '../model/AssetInputContracts.js';

/** Read exact immutable content only on explicit request. */
export async function readCreativeResource(resource, {baseUrl,readBytes,signal} = {}) {
  signal?.throwIfAborted();
  let bytes;
  if (readBytes) bytes=await readBytes(structuredClone(resource),signal);
  else {
    const base=baseUrl || globalThis.location?.href;
    if (!base) throw new Error('CREATIVE_ASSET_BASE_URL_REQUIRED');
    const {loadAssetCompiler}=await import('../production/CompilerModules.js');
    const {AssetCompiler}=await loadAssetCompiler();
    bytes=await new AssetCompiler().fetchBytes(new URL(resource.url,base).href,signal);
  }
  signal?.throwIfAborted();
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== resource.bytes)
    throw new Error('CREATIVE_ASSET_SIZE_MISMATCH');
  bytes=bytes.slice();
  if (await assetDigest(bytes) !== resource.sha256) throw new Error('CREATIVE_ASSET_HASH_MISMATCH');
  return bytes;
}

export async function loadCreativeAsset(id, options = {}) {
  const entry = creativeAssetEntries.find(item => item.id === id);
  if (!entry) throw new Error('CREATIVE_ASSET_UNAVAILABLE');
  const bytes=await readCreativeResource(entry.resource,options);
  assertEmbeddedGLB(bytes);
  return {kind:'glb',bytes,name:id.replaceAll('/','-')+'.glb'};
}
