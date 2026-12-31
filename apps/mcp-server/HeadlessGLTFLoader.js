import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { DataTexture, RepeatWrapping, ClampToEdgeWrapping, MirroredRepeatWrapping, NearestFilter, LinearFilter, NearestMipmapNearestFilter, LinearMipmapNearestFilter, NearestMipmapLinearFilter, LinearMipmapLinearFilter } from 'three';
import {readFile} from 'node:fs/promises';
import {RESOURCE_BUDGET} from '../../modules/asset/model/resourceBudget.js';

// Only known bundled resources may cross the local-file boundary. Never resolve a caller supplied path.
const trustedAssets = new Map([['/assets/cabinet.glb',new URL('../../public/assets/cabinet.glb',import.meta.url)]]);
async function readTrustedBytes(url) {
 const file=trustedAssets.get(url);
 return file ? new Uint8Array(await readFile(file)) : null;
}

const filters={9728:NearestFilter,9729:LinearFilter,9984:NearestMipmapNearestFilter,9985:LinearMipmapNearestFilter,9986:NearestMipmapLinearFilter,9987:LinearMipmapLinearFilter};
const wrapping={33071:ClampToEdgeWrapping,33648:MirroredRepeatWrapping,10497:RepeatWrapping};
// Headless GLTFLoader cannot use DOM Image/ImageBitmap. Decode trusted embedded bytes
// to real DataTextures; never drop a missing texture or fetch an external URI.
export function createHeadlessGLTFLoader() {
 const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).register(parser=>{
  let decodedTextureBytes=0;
  return {
  name:'AGENTSCAPE_headless_texture',
  async loadTexture(index) {
   const definition=parser.json.textures[index];
   const source=parser.json.images?.[definition.source];
   if (!Number.isInteger(source?.bufferView) || source.uri) throw new Error('AUTHORING_EXTERNAL_TEXTURE_UNSUPPORTED');
   const bytes=await parser.getDependency('bufferView',source.bufferView);
   // Plain GLBs (including the built-in cabinet) need no native image codec.
   const {default:sharp}=await import('sharp').catch(error=>{
    if(error.code==='ERR_MODULE_NOT_FOUND' && error.message.includes("package 'sharp'"))
     throw Object.assign(new Error('HEADLESS_TEXTURE_DECODER_REQUIRED: install sharp'),{code:'HEADLESS_TEXTURE_DECODER_REQUIRED',cause:error});
    throw error;
   });
   // Match the asset compiler's existing resource budget rather than applying
   // the former 256×256 authoring-only cap to normal imported PBR assets.
   const maxDimension=RESOURCE_BUDGET.maxTextureDimension.hard;
   const image=sharp(Buffer.from(bytes),{limitInputPixels:maxDimension*maxDimension});
   const {width,height}=await image.metadata();
   if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width>maxDimension||height>maxDimension)
     throw new Error('HEADLESS_TEXTURE_DIMENSION_LIMIT');
   const rgbaBytes=width*height*4;
   if(decodedTextureBytes+rgbaBytes>RESOURCE_BUDGET.textureVRAM.hard) throw new Error('HEADLESS_TEXTURE_BUDGET');
   decodedTextureBytes+=rgbaBytes;
   const {data,info}=await image.ensureAlpha().raw().toBuffer({resolveWithObject:true});
   const texture=new DataTexture(new Uint8Array(data),info.width,info.height);
   const sampler=parser.json.samplers?.[definition.sampler] || {};
   texture.magFilter=filters[sampler.magFilter] || LinearFilter;
   texture.minFilter=filters[sampler.minFilter] || LinearMipmapLinearFilter;
   texture.wrapS=wrapping[sampler.wrapS] || RepeatWrapping;
   texture.wrapT=wrapping[sampler.wrapT] || RepeatWrapping;
   texture.flipY=false;
   texture.name=definition.name || source.name || '';
   texture.needsUpdate=true;
   parser.associations.set(texture,{textures:index});
   return texture;
  }
  };
 });
 return {
  async loadBytes(bytes) {
   const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
   const gltf=await loader.parseAsync(buffer,'');
   if(!gltf.scene)throw new Error('ASSET_SCENE_MISSING');
   gltf.scene.animations=[...(gltf.animations || [])];
   return gltf.scene;
  },
  readTrustedBytes,
  async loadScene(url) {
   const trusted=await readTrustedBytes(url);
   if(trusted)return this.loadBytes(trusted);
   const gltf=await loader.loadAsync(url);
   if(!gltf.scene) throw new Error('ASSET_SCENE_MISSING');
   gltf.scene.animations=[...(gltf.animations || [])];
   return gltf.scene;
  }
 };
}
