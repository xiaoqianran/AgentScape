import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {VisualChunkResidency} from '../../modules/rendering/VisualChunkResidency.js';
import {createForestParents} from './far-forest.js';
import {createLoft} from '../rehearsal-loft/loft.js';
import {createRehearsalPiano} from '../rehearsal-loft/piano.js';

export const assets = ['/assets/freight/cheesebox-01-1k.glb','/assets/agent-robot.glb','/assets/cabinet.glb'];
export const route = [
  {name:'林道', position:[1,7,157], target:[0,1,116]},
  {name:'庄园外场', position:[-6,6,86], target:[0,1,50]},
  {name:'庭院', position:[8,4,34], target:[0,1.5,4]},
  {name:'舞台与二层', position:[7,4.2,7], target:[-2,2,-2]},
  {name:'庭院', position:[8,4,34], target:[0,1.5,4]},
  {name:'庄园外场', position:[-6,6,86], target:[0,1,50]},
  {name:'林道', position:[1,7,157], target:[0,1,116]}
];
const TREES = 24, PROPS = 6, CELLS = 64;
const CHUNK_INSTANCE_BYTES = TREES * 2 * 16 * 4;
const dimensions = [0.75,1.6,1.2];

function materialsOf(mesh) {
  return Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
}
function resources(root) {
  const geometries=new Set(), materials=new Set(), textures=new Set(), skeletons=new Set();
  root.traverse(object=>{
    if(object.geometry)geometries.add(object.geometry);
    if(object.skeleton)skeletons.add(object.skeleton);
    for(const material of materialsOf(object)) {
      materials.add(material);
      for(const value of Object.values(material))if(value?.isTexture)textures.add(value);
    }
  });
  return {geometries,materials,textures,skeletons};
}
function disposeResources(pool) {
  const images=new Set();
  for(const texture of pool.textures){
    if(texture.source.data?.close)images.add(texture.source.data);
    texture.dispose();
  }
  for(const image of images)image.close();
  for(const name of ['geometries','materials','skeletons'])for(const resource of pool[name])resource.dispose();
}
async function loadModel(path,index) {
  const response=await fetch(path,{cache:'no-store'});
  if(!response.ok)throw new Error('Asset unavailable '+path);
  const bytes=await response.arrayBuffer();
  const decoded=await new GLTFLoader().parseAsync(bytes,new URL('./',response.url).href);
  const model=decoded.scene, wrapper=new THREE.Group();
  const box=new THREE.Box3().setFromObject(model), size=box.getSize(new THREE.Vector3());
  if(box.isEmpty() || !Number.isFinite(size.length())) {
    disposeResources(resources(model));
    throw new Error('Asset geometry empty '+path);
  }
  const fit=dimensions[index]/Math.max(size.x,size.y,size.z);
  model.scale.multiplyScalar(fit);
  const center=box.getCenter(new THREE.Vector3());
  model.position.sub(new THREE.Vector3(center.x,box.min.y,center.z).multiplyScalar(fit));
  wrapper.add(model);
  return {path,bytes:bytes.byteLength,wrapper};
}
function treeMatrices({index,x,z},write){
  const matrix=new THREE.Matrix4(), v=new THREE.Vector3(), s=new THREE.Vector3();
  const q=new THREE.Quaternion(), yAxis=new THREE.Vector3(0,1,0);
  let seed=(index+1)*1979;
  const random=()=>{
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  };
  for(let i=0;i<TREES;i++){
    const dx=x+(random()-.5)*14,dz=z+(random()-.5)*14,scale=.54+random()*.95;
    q.setFromAxisAngle(yAxis,random()*Math.PI*2);s.setScalar(scale);
    v.set(dx,.76*scale,dz);matrix.compose(v,q,s);write(matrix,i,scale);
  }
  return random;
}

export async function openEstate(scene,mode) {
  const results=await Promise.allSettled(assets.map(loadModel));
  const models=results.filter(item=>item.status==='fulfilled').map(item=>item.value);
  const ownership=new THREE.Group();
  for(const {wrapper} of models)ownership.add(wrapper);
  if(models.length!==assets.length) {
    disposeResources(resources(ownership));
    throw results.find(item=>item.status==='rejected').reason;
  }
  const loft=createLoft({THREE,scene});
  const piano=createRehearsalPiano(THREE,{id:'estate-piano',position:loft.piano});
  loft.root.add(piano.object);
  const terrain=new THREE.Group(), visual=new THREE.Group();
  scene.add(terrain,visual);
  scene.background=new THREE.Color(0x6b687f);
  scene.fog=new THREE.FogExp2(0x6b687f,0.009);
  const mesh=(geometry,color,position)=>{
    const object=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color}));
    object.position.set(...position);terrain.add(object);return object;
  };
  mesh(new THREE.BoxGeometry(212,.2,202),0x3d4d37,[0,-.28,84]);
  mesh(new THREE.BoxGeometry(5,.04,177),0x91857a,[0,-.16,92]);
  const sun=new THREE.DirectionalLight(0xffdfa9,1.9);sun.position.set(-30,72,38);terrain.add(sun);
  const hill=new THREE.SphereGeometry(1,20,12);
  for(const [x,y,z] of [[-54,0,153],[51,0,142],[-60,0,71],[59,0,59]]) {
    const ridge=mesh(hill,0x4e5651,[x,y,z]);ridge.scale.set(24,18,22);
  }
  const trunkGeo=new THREE.CylinderGeometry(.085,.13,1.6,5);
  const crownGeo=new THREE.ConeGeometry(.95,3,7);
  const trunkMat=new THREE.MeshStandardMaterial({color:0x4f3d35});
  const crownMat=new THREE.MeshStandardMaterial({color:0x274536});
  for(const [geo,mat] of [[trunkGeo,trunkMat],[crownGeo,crownMat]])ownership.add(new THREE.Mesh(geo,mat));
  const chunks=Array.from({length:CELLS},(_,i)=>({
    id:'grove-'+i, index:i, x:(i%8-3.5)*16, z:17+16*Math.floor(i/8), bytes:CHUNK_INSTANCE_BYTES
  }));
  const state={created:0,released:0,activeProps:0};
  function load(chunk) {
    const {id,index,x,z,bytes}=chunk;
    const object=new THREE.Group();
    object.name=id;
    const trunks=new THREE.InstancedMesh(trunkGeo,trunkMat,TREES);
    const crowns=new THREE.InstancedMesh(crownGeo,crownMat,TREES);
    const crown=new THREE.Matrix4();
    const random=treeMatrices(chunk,(m,i,scale)=>{
      trunks.setMatrixAt(i,m);
      crown.copy(m);crown.elements[13]=2.43*scale;
      crowns.setMatrixAt(i,crown);
    });
    object.add(trunks,crowns);
    for(let i=0;i<PROPS;i++){
      const prop=clone(models[i%models.length].wrapper);
      prop.name=id+'-prop-'+i;
      prop.position.set(x+(random()-.5)*9,0,z+(random()-.5)*9);
      prop.rotation.y=random()*Math.PI*2;object.add(prop);
    }
    state.created++;state.activeProps+=PROPS;
    return {object,bytes,dispose(){
      object.traverse(child=>child.skeleton?.dispose());
      trunks.dispose();crowns.dispose();object.removeFromParent();object.clear();
      state.released++;state.activeProps-=PROPS;
    }};
  }
  const residency=mode!=='all' ? new VisualChunkResidency({
    parent:visual,chunks,load,radius:43,retention:9,maxChunks:20,
    maxBytes:20*CHUNK_INSTANCE_BYTES,maxStarts:4
  }) : null;
  const far=mode==='hlod'?createForestParents({parent:scene,chunks,trees:TREES,treeMatrices}):null;
  const all=residency?[]:chunks.map(chunk=>load(chunk));
  for(const resource of all)visual.add(resource.object);
  return {
    assets:models.map(({path,bytes})=>({path,bytes})),    authored:{chunks:CELLS,trees:CELLS*TREES,glbInstances:CELLS*PROPS,buildingFloors:2},
    update(position){
      residency?.update(position.x,position.z);
      if(far)far.update(new Set(visual.children.map(object=>object.name)));
      return this.read();
    },
    near(position){
      let id=null,distance=Infinity;
      for(const chunk of chunks){
        const next=(position.x-chunk.x)**2+(position.z-chunk.z)**2;
        if(next<distance){id=chunk.id;distance=next;}
      }
      return {id,attached:visual.children.some(object=>object.name===id&&object.parent===visual)};
    },
    read(){
      const stream=residency?.status();
      return {far:far?.read()??null,resident:visual.children.length,activeProps:state.activeProps,loaded:state.created,released:state.released,
        pending:stream?.pending??0,errors:stream?.errors??0,disposeErrors:stream?.disposeErrors??0,
        reservedInstanceBytes:stream?.reservedBytes??(visual.children.length*CHUNK_INSTANCE_BYTES)};
    },
    close(){
      piano.object.removeFromParent();piano.dispose();
      far?.dispose();residency?.dispose();for(const resource of all)resource.dispose();
      const base=resources(terrain), room=resources(loft.root), library=resources(ownership);
      for(const pool of [room,library])for(const key of Object.keys(base))for(const resource of pool[key])base[key].add(resource);
      disposeResources(base);loft.root.removeFromParent();terrain.removeFromParent();visual.removeFromParent();
      return this.read();
    }
  };
}
