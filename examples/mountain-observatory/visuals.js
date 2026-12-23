import * as THREE from 'three';
import {VisualChunkResidency} from '../../modules/rendering/VisualChunkResidency.js';
import {createForestParents} from '../music-estate/far-forest.js';
import {createRegionAssets} from './region-assets.js';

export const OBSERVATORY_REGIONS=Object.freeze([
  Object.freeze({id:'west',assets:Object.freeze([
    {id:'visual.west.crate',asset:'cheese',position:[-27,0,3.4],size:.84,yaw:.2},
    {id:'visual.west.cabinet',asset:'cabinet',position:[-17,0,-3.8],size:1.2,yaw:-.6}
  ])}),
  Object.freeze({id:'bridge',assets:Object.freeze([
    {id:'visual.bridge.cabinet',asset:'cabinet',position:[1.5,0,1.17],size:.33,yaw:Math.PI*.5}
  ])}),
  Object.freeze({id:'east',assets:Object.freeze([
    {id:'visual.east.robot',asset:'robot',position:[43,0,3.8],size:1.45,yaw:-1.4},
    {id:'visual.east.cabinet',asset:'cabinet',position:[34,0,-4.1],size:1.18,yaw:.6}
  ])})
]);
export const OBSERVATORY_VISUAL_HOLDOUT=Object.freeze([
  {id:'west-ridge',eye:[-68,11,25],look:[-31,0,0],regions:['west']},
  {id:'west-bank',eye:[-14,6,-9],look:[3,0,0],regions:['west','bridge']},
  {id:'bridge-from-river',eye:[0,7,21],look:[16,0,0],regions:['bridge']},
  {id:'east-bank',eye:[14,6,9],look:[35,0,0],regions:['bridge','east']},
  {id:'east-ridge',eye:[68,15,-22],look:[50,1,0],regions:['east']}
]);

// World geometry in the Physics module owns the deck, walkable land and
// tower shell. This file only creates detached scenery and decorative assets.
const cellSide=8, trees=16, cellBytes=trees*2*16*4;
const grove=Object.freeze(Array.from({length:cellSide**2},(_,index)=>{
  const row=Math.floor(index/cellSide), side=row<4?-1:1;
  const ring=side<0?3-row:row-4;
  return Object.freeze({id:'ridge-'+index,index,x:[-83,-63,-43,-23,23,43,63,83][index%cellSide],
    z:side*(17+ring*16),bytes:cellBytes});
}));

export function observatoryRegionsAt(x){
  if(!Number.isFinite(x))throw new RangeError('OBSERVATORY_VISUAL_POSITION_INVALID');
  return ['west','bridge','east'].filter(id=>id==='west'?x< -9:id==='east'?x>9:x> -17&&x<17);
}

function treeMatrices({index,x,z},emit){
  let seed=(index+257)*1979;
  const random=()=>{
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  };
  const matrix=new THREE.Matrix4(),pos=new THREE.Vector3(),scaleVector=new THREE.Vector3();
  const q=new THREE.Quaternion(),yAxis=new THREE.Vector3(0,1,0);
  for(let i=0;i<trees;i++){
    const px=x+18*(random()-.5),pz=z+10*(random()-.5),scale=.64+random()*1.4;
    pos.set(px,.76*scale,pz);scaleVector.setScalar(scale);
    q.setFromAxisAngle(yAxis,random()*Math.PI*2);
    matrix.compose(pos,q,scaleVector);
    emit(matrix,i,scale);
  }
}

function createScenery(scene){
  const root=new THREE.Group();root.name='Observatory visual scenery';
  const ownGeometry=new Set(),ownMaterial=new Set();
  const geometry=g=>(ownGeometry.add(g),g);
  const material=color=>{const m=new THREE.MeshStandardMaterial({color,roughness:.93});ownMaterial.add(m);return m;};
  const shale=material(0x605a66),ground=material(0x4c573e),pediment=material(0x787186);
  const river=new THREE.MeshStandardMaterial({color:0x88829d,roughness:.38,metalness:.10});
  ownMaterial.add(river);
  function object(g,m,[x,y,z],scale){
    const mesh=new THREE.Mesh(g,m);
    mesh.position.set(x,y,z);if(scale)mesh.scale.fromArray(scale);
    root.add(mesh);return mesh;
  }
  // Below colliders: visual floor texture can change without rewriting navigability.
  const bank=geometry(new THREE.BoxGeometry(84,.8,164));
  for(const side of [-1,1])object(bank,ground,[54*side,-.56,0]);
  object(geometry(new THREE.BoxGeometry(24,.1,170)),river,[0,-2.7,0]);
  const hill=geometry(new THREE.IcosahedronGeometry(1,2));
  for(const [x,y,z,w,h,d] of [[-65,-7,-74,37,26,24],[-35,-9,76,24,22,31],[55,-7,-72,31,23,24],
    [76,-7,61,31,25,30],[-80,-10,61,22,16,32],[35,-12,67,22,21,27]])
    object(hill,x>0?pediment:shale,[x,y,z],[w,h,d]);
  scene.add(root);
  return {root,close(){root.removeFromParent();root.clear();for(const g of ownGeometry)g.dispose();for(const m of ownMaterial)m.dispose();}};
}

function makeForest(scene){
  const nearGroup=new THREE.Group();nearGroup.name='Observatory near forest';scene.add(nearGroup);
  const trunkG=new THREE.CylinderGeometry(.085,.13,1.6,5), crownG=new THREE.ConeGeometry(.95,3,7);
  const trunkM=new THREE.MeshStandardMaterial({color:0x4f3d35});
  const crownM=new THREE.MeshStandardMaterial({color:0x274536});
  const far=createForestParents({parent:scene,chunks:grove,trees,treeMatrices});
  const near=new VisualChunkResidency({parent:nearGroup,chunks:grove,radius:32,retention:8,
    maxChunks:18,maxBytes:18*cellBytes,maxStarts:4,
    load(cell) {
      const object=new THREE.Group();object.name=cell.id;
      const trunks=new THREE.InstancedMesh(trunkG,trunkM,trees),crowns=new THREE.InstancedMesh(crownG,crownM,trees);
      const crownMatrix=new THREE.Matrix4();
      treeMatrices(cell,(m,i,s)=>{
        trunks.setMatrixAt(i,m);crownMatrix.copy(m);crownMatrix.elements[13]=2.43*s;crowns.setMatrixAt(i,crownMatrix);
      });
      object.add(trunks,crowns);
      return {object,bytes:cell.bytes,dispose(){trunks.dispose();crowns.dispose();object.removeFromParent();object.clear();}};
    }});
  // Far proxies are ready before the first near selection or a slow GLB load.
  far.update(new Set());
  const read=()=>{
    const n=near.status(),f=far.read();
    return {authored:grove.length,totalTrees:grove.length*trees,near:n.resident,nearIds:n.residentIds,
      far:f.activeFarCells,parents:f.visibleParents,changedParents:f.changedParents,
      covered:n.resident+f.activeFarCells,pending:n.pending,desired:n.desired,ready:n.ready,
      created:n.loaded,released:n.evicted,errors:n.errors+n.disposeErrors};
  };
  return {read,update(x,z){near.update(x,z);far.update(new Set(near.status().residentIds));},
    close(){far.dispose();near.dispose();nearGroup.removeFromParent();
      trunkG.dispose();crownG.dispose();trunkM.dispose();crownM.dispose();}};
}

const next=()=>new Promise(resolve=>setTimeout(resolve,16));
const coordinates=position=>{
  const [x,y,z]=Array.isArray(position)?position:[position?.x,position?.y,position?.z];
  if(![x,y,z].every(Number.isFinite))throw new RangeError('OBSERVATORY_VISUAL_POSITION_INVALID');
  return [x,y,z];
};
const issue=code=>Object.assign(new Error(code),{code});

export function createObservatoryVisuals({scene,renderer,assetLoader,createAssets=createRegionAssets}={}){
  if(!scene?.isScene)throw new TypeError('Observatory visuals requires a Three.js Scene');
  const assets=createAssets({parent:scene,regions:OBSERVATORY_REGIONS,renderer,assetLoader});
  const scenery=createScenery(scene),forest=makeForest(scene);
  let selection=[], retained=[], closed=false, closing=null;
  const layout=OBSERVATORY_REGIONS.map(({id,assets})=>({id,assets:assets.map(({id,asset})=>({id,asset}))}));
  function read({identities=true}={}){
    const status=assets.status();
    const visible=identities?layout.flatMap(region=>region.assets.flatMap(spec=>{
      const node=assets.root?.getObjectByName(spec.id);
      if(!node||node.userData.visualAssetId!==spec.id)return [];
      const geometries=new Set();
      node.traverse(child=>{if(child.isMesh&&child.geometry)geometries.add(child.geometry.uuid);});
      return [{region:region.id,id:spec.id,source:spec.asset,nodeId:node.uuid,geometryIds:[...geometries]}];
    })):null;
    return {selection:[...selection],retained:[...retained],layout,regions:{...status,visible},
      forest:forest.read(),closed};
  }
  function update(position){
    if(closed)return read();
    const [x,,z]=coordinates(position);
    selection=observatoryRegionsAt(x);
    const old=assets.status(), desiredResident=selection.every(id=>old.residentIds.includes(id));
    // Keep the outgoing attachment, not merely the URL. Every destination
    // region references the same cabinet, so it retains decoded identity
    // through the overlap without keeping old exclusive models indefinitely.
    retained=desiredResident?[]:old.residentIds.filter(id=>!selection.includes(id));
    assets.update(selection,retained);
    forest.update(x,z);
    return read({identities:false});
  }
  async function settle(position,{timeoutMs=5000,signal}={}){
    const at=coordinates(position);
    if(!Number.isFinite(timeoutMs)||timeoutMs<=0)throw new RangeError('OBSERVATORY_VISUAL_TIMEOUT_INVALID');
    const expires=performance.now()+timeoutMs;
    do{
      if(closed)throw issue('OBSERVATORY_VISUALS_CLOSED');
      if(signal?.aborted)throw signal.reason??issue('OBSERVATORY_VISUALS_CANCELED');
      const s=update(at);
      if(s.regions.faulted||s.regions.failed?.length||s.forest.errors)throw issue('OBSERVATORY_VISUALS_LOAD_FAILED');
      if(s.regions.ready&&s.forest.ready&&s.retained.length===0)return read();
      await next();
    }while(performance.now()<expires);
    if(closed)throw issue('OBSERVATORY_VISUALS_CLOSED');
    if(signal?.aborted)throw signal.reason??issue('OBSERVATORY_VISUALS_CANCELED');
    throw issue('OBSERVATORY_VISUALS_SETTLE_TIMEOUT');
  }
  function close(){
    if(closing)return closing;
    closed=true;selection=[];retained=[];
    forest.close();scenery.close();
    closing=Promise.resolve().then(()=>assets.close()).then(read);
    return closing;
  }
  return {update,settle,read,close};
}
