import {createPoseRecord} from '../../../foundation/PoseRecord.js';
import {createRuntimeAssetRegistry} from '../RuntimeAssetRegistry.js';
import {assetManifests} from '../registry/manifests/index.js';
import {orderParts, ROOT_PART} from '../model/parts.js';

// Physical links come from the asset contract, never from fabricated meshes.
class HeadlessAssetLoader {
  constructor({registry}){this.registry=registry;}
  async instantiate(id,{signal}={}){
    signal?.throwIfAborted();
    const manifest=this.registry.getManifest(id),object=createPoseRecord(),parents=new Map([[ROOT_PART,object]]);
    object.parts=new Map();
    for(const [name,p] of orderParts(manifest.parts??{})){
      if(!p.joint)continue;
      const parent=parents.get(p.parent??ROOT_PART);
      if(!parent)throw new Error('Missing parent link: '+p.parent);
      const node=createPoseRecord((p.joint.parentAnchor??[0,0,0]).map((v,i)=>v-(p.joint.childAnchor?.[i]??0)));
      node.parent=parent;parents.set(name,node);object.parts.set(p.node,node);
    }
    return {object,manifest};
  }
}
export function createHeadlessAssets(){
  const manifests=Object.values(assetManifests).filter(a=>a.source.kind==='builtin');
  return createRuntimeAssetRegistry({manifests,createLoader:options=>new HeadlessAssetLoader(options)});
}
