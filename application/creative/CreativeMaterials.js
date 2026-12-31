import { creativeMaterialEntries } from '../../modules/asset/creative/materialEntries.js';
import { readCreativeResource } from '../../modules/asset/creative/loadCreativeAsset.js';

/** A renderer-owned, adjustable PBR material. Caller owns its textures and material. */
export async function loadCreativeMaterial(id, options = {}) {
  const entry=creativeMaterialEntries.find(item=>item.id===id);
  if (!entry) throw new Error('CREATIVE_MATERIAL_UNAVAILABLE');
  if (typeof document === 'undefined') throw new Error('CREATIVE_MATERIAL_REQUIRES_BROWSER');
  const THREE=await import('three');
  const size=options.surfaceMeters || [1,1];
  if (!Array.isArray(size) || size.length!==2 || size.some(x=>!Number.isFinite(x)||x<=0))
    throw new TypeError('CREATIVE_MATERIAL_INVALID_SCALE');
  const loader=new THREE.TextureLoader(), loaded={};
  try {
    for (const [name,resource] of Object.entries(entry.resource.maps)) {
      const bytes=await readCreativeResource(resource,options);
      const url=URL.createObjectURL(new Blob([bytes],{type:'image/jpeg'}));
      try {loaded[name]=await loader.loadAsync(url);}
      finally {URL.revokeObjectURL(url);}
      const texture=loaded[name];
      texture.colorSpace=name==='baseColor'?THREE.SRGBColorSpace:THREE.NoColorSpace;
      texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
      texture.repeat.set(size[0]/entry.worldSizeMeters[0],size[1]/entry.worldSizeMeters[1]);
      texture.needsUpdate=true;
    }
    options.signal?.throwIfAborted();
    return new THREE.MeshStandardMaterial({map:loaded.baseColor,normalMap:loaded.normalGL,roughnessMap:loaded.roughness,roughness:1,metalness:0});
  } catch(error) {
    for(const texture of Object.values(loaded)) texture.dispose();
    throw error;
  }
}
