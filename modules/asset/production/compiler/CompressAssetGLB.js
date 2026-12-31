import { Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { assertEmbeddedGLB, assetDigest } from '../../model/AssetInputContracts.js';
import { createAssetGLTFIO } from './gltfIO.js';

const extensionName=EXTMeshoptCompression.EXTENSION_NAME;
const knownExtensions=new Set(ALL_EXTENSIONS.map(item=>item.EXTENSION_NAME));
const viewBytes=array=>new Uint8Array(array.buffer,array.byteOffset,array.byteLength);
const equalBytes=(a,b)=>a.byteLength===b.byteLength&&a.every((value,index)=>value===b[index]);

function triangleCycle(a,b) {
  if(a.length!==b.length||a.length%3!==0)return false;
  for(let i=0;i<a.length;i+=3) {
    const x=a[i],y=a[i+1],z=a[i+2],u=b[i],v=b[i+1],w=b[i+2];
    if(!(x===u&&y===v&&z===w||x===v&&y===w&&z===u||x===w&&y===u&&z===v))return false;
  }
  return true;
}

/** Accept only the triangle codec's orientation-preserving cyclic rotations.
 * The full standard GLB is subsequently compared, including all texture bytes,
 * materials, node/mesh identities, animations, extras and geometry. */
async function sameDecodedAsset(io,source,normalized,compressed) {
  const decoded=await io.readBinary(compressed);
  decoded.getRoot().listExtensionsUsed().find(extension=>extension.extensionName===extensionName)?.dispose();
  const a=source.getRoot().listAccessors(),b=decoded.getRoot().listAccessors();
  if(a.length!==b.length)return false;
  const triangles=new Set(source.getRoot().listMeshes().flatMap(mesh=>mesh.listPrimitives())
    .filter(primitive=>primitive.getMode()===Primitive.Mode.TRIANGLES)
    .map(primitive=>primitive.getIndices()).filter(Boolean));
  for(let i=0;i<a.length;i++) {
    const before=a[i].getArray(),after=b[i].getArray();
    if(!before||!after||before.constructor!==after.constructor||before.length!==after.length)return false;
    if(equalBytes(viewBytes(before),viewBytes(after)))continue;
    // Shared accessors with another usage must remain byte-exact.
    if(!triangles.has(a[i])||a[i].listParents().some(parent=>parent.propertyType!=='Root'&&
      (parent.propertyType!=='Primitive'||parent.getMode()!==Primitive.Mode.TRIANGLES||parent.getIndices()!==a[i]))||
      !triangleCycle(before,after))return false;
    b[i].setArray(before.slice());
  }
  return equalBytes(normalized,await io.writeBinary(decoded));
}

/** Optional, verified geometry compression. Never quantizes, simplifies, bakes
 * or changes the source bytes. Returns the original when compression cannot
 * produce a smaller equivalent asset; does not transcode image formats. */
export async function compressAssetGLB({bytes,signal}={}) {
  signal?.throwIfAborted();
  const json=assertEmbeddedGLB(bytes);
  const input=new Uint8Array(bytes);
  const sourceHash=await assetDigest(input);
  const base={codec:'meshopt',sourceHash,beforeBytes:input.byteLength};
  const unchanged=reason=>({...base,status:'unchanged',bytes:input,sha256:sourceHash,afterBytes:input.byteLength,reason});
  if(json.extensionsUsed?.includes(extensionName))return unchanged('ALREADY_COMPRESSED');
  if(json.extensionsUsed?.some(name=>!knownExtensions.has(name)))return unchanged('UNSUPPORTED_EXTENSION');
  const io=createAssetGLTFIO();
  const source=await io.readBinary(input);
  signal?.throwIfAborted();
  const normalized=await io.writeBinary(source);
  // This is intentionally not the meshopt() transform: that helper quantizes
  // and reorders geometry. Enable only the lossless bitstream codec.
  const extension=source.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({method:EXTMeshoptCompression.EncoderMethod.QUANTIZE});
  let output;
  try {output=await io.writeBinary(source);}
  finally {extension.dispose();}
  signal?.throwIfAborted();
  if(output.byteLength>=input.byteLength)return unchanged('NO_SIZE_REDUCTION');
  if(!assertEmbeddedGLB(output).extensionsRequired?.includes(extensionName))return unchanged('NO_MESHOPT_PAYLOAD');
  if(!await sameDecodedAsset(io,source,normalized,output))return unchanged('DECODED_CONTENT_CHANGED');
  signal?.throwIfAborted();
  return {...base,status:'compressed',bytes:output,sha256:await assetDigest(output),afterBytes:output.byteLength};
}
