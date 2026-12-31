import * as THREE from 'three';
import {creativeThreeLiveKitEntries} from '../../modules/asset/creative/threeLiveKitEntries.js';
import {exportPromotionGLB} from '../world-authoring/AuthoringPromotionSource.js';
import {disposeObject3D} from '../../modules/rendering/disposeObject3D.js';

const architecture=async()=> (await import('./vendor/three-live/three-live-kit-architecture.js')).installArchitectureKit(THREE).Architecture;
const furniture=async()=> (await import('./vendor/three-live/three-live-kit-furniture.js')).installFurnitureKit(THREE).Furniture;

function parameters(id,input){
  const schema=creativeThreeLiveKitEntries.find(e=>e.id===id)?.parameters.properties;
  if(!schema)throw new Error('CREATIVE_GENERATOR_UNAVAILABLE');
  if(!input||typeof input!=='object'||Array.isArray(input)||![Object.prototype,null].includes(Object.getPrototypeOf(input)))throw new TypeError('THREE_LIVE_PARAMETERS_INVALID');
  const result={};
  for(const key of Object.keys(input))if(!Object.hasOwn(schema,key))throw new TypeError('THREE_LIVE_PARAMETER_UNKNOWN: '+key);
  for(const [key,rule] of Object.entries(schema)){
    const value=Object.hasOwn(input,key)?input[key]:rule.default;
    if(value===undefined&&!Object.hasOwn(input,key))continue;
    if(typeof value!==rule.type||
      (rule.type==='number'&&(!Number.isFinite(value)||value<rule.minimum||value>rule.maximum))||
      (rule.enum&&!rule.enum.includes(value))||(rule.pattern&&!new RegExp(rule.pattern).test(value)))throw new TypeError('THREE_LIVE_PARAMETER_INVALID: '+key);
    result[key]=value;
  }
  return result;
}

const standard=color=>new THREE.MeshStandardMaterial({color,roughness:.7});
function mesh(name,geometry,material){
  const m=new THREE.Mesh(geometry,material);
  m.name=name;return m;
}

// v2.0.1 sometimes stores a POJO bounds; native Three r188 expects Box3/Sphere.
// Normalize only generated geometry, with no modification to upstream or THREE.
function normalize(root){
  root.traverse(node=>{
    if(!node.isMesh)return;
    const g=node.geometry;
    if(!(g instanceof THREE.BufferGeometry)||!g.attributes.position?.count||!g.attributes.position.array.every(Number.isFinite))throw new Error('THREE_LIVE_GEOMETRY_INVALID');
    if(g.boundingBox && !(g.boundingBox instanceof THREE.Box3))g.boundingBox=null;
    if(g.boundingSphere && !(g.boundingSphere instanceof THREE.Sphere))g.boundingSphere=null;
    g.computeBoundingBox();g.computeBoundingSphere();
    node.castShadow=true;node.receiveShadow=true;
  });
  return root;
}

export async function createCreativeThreeLiveKitObject(id,input={}){
  const p=parameters(id,input);
  let root;
  try{
    if(id==='three-live.window'){
      const kit=await architecture(),{color,...spec}=p;
      const frame=standard(color),glass=new THREE.MeshStandardMaterial({color:0xb8d8e8,transparent:true,opacity:.35,roughness:.08,metalness:.05});
      root=kit.createWindowGroup({...spec,name:'CreativeWindow'},{frame:[frame,glass],sash:[frame,glass],glass});
    }else if(id==='three-live.roof'){
      const kit=await architecture(),{color,...spec}=p;
      root=new THREE.Group();root.name='CreativeRoof';
      root.add(mesh('RoofShell',new kit.RoofGeometry(spec),standard(color)));
    }else{
      const kit=await furniture();
      const geo=new kit.LampGeometry(p);
      root=new THREE.Group();root.name='CreativeLamp';
      root.add(mesh('LampBody',geo,kit.materials(geo)));
    }
    return normalize(root);
  }catch(error){if(root)disposeObject3D(root);throw error;}
}

export async function buildCreativeThreeLiveKitGLB(id,input={},options={}){
  const root=await createCreativeThreeLiveKitObject(id,input);
  try{
    if(options.materialId){
      const {loadCreativeMaterial}=await import('./CreativeMaterials.js');
      const material=await loadCreativeMaterial(options.materialId,options);
      const old=new Set(),retained=new Set();
      const replace=m=>{
        if(m.transparent || m.emissive?.getHex()!==0){retained.add(m);return m}
        old.add(m);return material;
      };
      root.traverse(node=>{if(node.isMesh)node.material=Array.isArray(node.material)?node.material.map(replace):replace(node.material);});
      for(const m of old)if(!retained.has(m))m.dispose();
      if(!old.size)material.dispose();
    }
    return await exportPromotionGLB({object:root});
  }finally{disposeObject3D(root);}
}
