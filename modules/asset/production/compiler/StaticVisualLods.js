import {getBounds, Primitive, PropertyType} from '@gltf-transform/core';
import {cloneDocument, prune, simplify} from '@gltf-transform/functions';
import {assertEmbeddedGLB, assetDigest} from '../../model/AssetInputContracts.js';
import {createAssetGLTFIO} from './gltfIO.js';
import {RESOURCE_BUDGET} from '../../model/resourceBudget.js';

const errorWithCode=(code,message)=>Object.assign(new Error(message),{code});
function staticMeshSignature(document) {
  const root=document.getRoot(), meshes=root.listMeshes();
  if(root.listAnimations().length || root.listSkins().length || meshes.some(m=>m.listPrimitives().some(p=>p.listTargets().length)))
    throw errorWithCode('LOD_STATIC_ONLY','Visual LOD does not support animated, skinned or morph-target assets');
  const counts=meshes.map(mesh=>mesh.listPrimitives().map(p=>{
    const positions=p.getAttribute('POSITION');
    const count=p.getIndices()?.getCount()??positions?.getCount();
    if(p.getMode()!==Primitive.Mode.TRIANGLES||!positions||!Number.isInteger(count)||count<3||count%3)
      throw errorWithCode('LOD_TRIANGLES_REQUIRED','Visual LOD requires nonempty triangle primitives');
    return count/3;
  }));
  const triangles=counts.flat().reduce((a,b)=>a+b,0);
  if(!triangles||!root.listScenes().length)throw errorWithCode('LOD_TRIANGLES_REQUIRED','Visual LOD requires a scene and triangles');
  const bounds=root.listScenes().map(scene=>getBounds(scene));
  if(bounds.some(b=>![...b.min,...b.max].every(Number.isFinite)))throw errorWithCode('LOD_BOUNDS_INVALID','Visual LOD requires finite scene bounds');
  return {triangles,counts,bounds,nodes:root.listNodes().length,materials:root.listMaterials().length};
}

function preservesStructure(base, level, error) {
  if(base.nodes!==level.nodes||base.materials!==level.materials||base.counts.length!==level.counts.length||base.bounds.length!==level.bounds.length)
    return false;
  if(base.counts.some((mesh,i)=>mesh.length!==level.counts[i].length||mesh.some((n,j)=>level.counts[i][j]>n)))return false;
  return base.bounds.every((bounds,i)=>{
    const other=level.bounds[i], extent=Math.hypot(...bounds.max.map((n,j)=>n-bounds.min[j]));
    const tolerance=Math.max(1e-5,error*extent);
    return ['min','max'].every(key=>bounds[key].every((n,j)=>Math.abs(n-other[key][j])<=tolerance));
  });
}

/** Explicit offline-only visual derivatives. The original GLB is never replaced;
 * no collision geometry, semantic manifest, animation, or storage is modified.
 * Ratios are targets, not guaranteed reductions. No new npm dependency: the
 * pinned Three.js distribution includes the WASM MeshoptSimplifier.
 */
export async function buildStaticVisualLods({bytes,ratios=[.5,.2],error=.01,io=createAssetGLTFIO()}={}) {
  if(!(bytes instanceof Uint8Array)||bytes.byteLength>RESOURCE_BUDGET.maxInputBytes)
    throw errorWithCode('LOD_INPUT_INVALID','Expected a bounded Uint8Array GLB');
  if(!Array.isArray(ratios)||!ratios.length||ratios.length>3||ratios.some((r,i)=>!Number.isFinite(r)||r<=0||r>=1||(i&&r>=ratios[i-1]))||
    !Number.isFinite(error)||error<=0||error>.05)
    throw errorWithCode('LOD_OPTIONS_INVALID','Expected up to three descending ratios in (0,1) and error in (0,.05]');
  const originalBytes=new Uint8Array(bytes); assertEmbeddedGLB(originalBytes);
  const sourceHash=await assetDigest(originalBytes);
  const source=await io.readBinary(originalBytes);
  const base=staticMeshSignature(source);
  if(base.triangles*3>RESOURCE_BUDGET.renderVertices.hard)throw errorWithCode('LOD_GEOMETRY_LIMIT','Visual LOD exceeds the triangle-corner budget');
  const {MeshoptSimplifier}=await import('three/examples/jsm/libs/meshopt_simplifier.module.js');
  if(!MeshoptSimplifier.supported)throw errorWithCode('LOD_SIMPLIFIER_UNAVAILABLE','WASM mesh simplifier unavailable');
  await MeshoptSimplifier.ready;
  const levels=[];
  let lastTriangles=base.triangles,lastBytes=originalBytes.byteLength;
  for(const ratio of ratios){
    const document=cloneDocument(source);
    await document.transform(simplify({simplifier:MeshoptSimplifier,ratio,error,lockBorder:true}),
      prune({propertyTypes:[PropertyType.ACCESSOR,PropertyType.BUFFER],keepAttributes:true,keepLeaves:true}));
    let metrics;
    try{metrics=staticMeshSignature(document);}catch(e){if(!e.code?.startsWith('LOD_'))throw e;levels.push({ratio,status:'skipped',reason:e.code});continue;}
    if(!preservesStructure(base,metrics,error)){levels.push({ratio,status:'skipped',reason:'LOD_STRUCTURE_CHANGED'});continue;}
    const output=await io.writeBinary(document);
    if(metrics.triangles>=lastTriangles||output.byteLength>=lastBytes){
      levels.push({ratio,status:'skipped',reason:'LOD_NO_ADDITIONAL_REDUCTION',triangles:metrics.triangles,byteLength:output.byteLength});continue;
    }
    levels.push({ratio,status:'generated',triangles:metrics.triangles,byteLength:output.byteLength,bytes:output,hash:await assetDigest(output)});
    lastTriangles=metrics.triangles;lastBytes=output.byteLength;
  }
  return {sourceHash,originalBytes,sourceTriangles:base.triangles,error,levels};
}
