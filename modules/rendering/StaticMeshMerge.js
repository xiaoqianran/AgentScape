import * as THREE from 'three/webgpu';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {safeOpaqueMesh,visibleInScene} from './HiZOcclusion.js';

const MiB=1024*1024;
const geometryBytes=g=>g.index.array.byteLength+Object.values(g.attributes).reduce((n,a)=>n+a.array.byteLength,0);
const attributes=g=>Object.entries(g.attributes).sort(([a],[b])=>a.localeCompare(b));
const keyOf=g=>attributes(g).map(([name,a])=>[name,a.itemSize,a.normalized,a.array.constructor.name,a.gpuType].join(':')).join('|');
const geometryState=g=>({geometry:g,index:g.index,indexVersion:g.index.version,
  attributes:attributes(g).map(([name,a])=>[name,a,a.version,a.count]),range:[g.drawRange.start,g.drawRange.count]});
function matches(g,state){
  if(g!==state.geometry||g.index!==state.index||g.index.version!==state.indexVersion||
    g.drawRange.start!==state.range[0]||g.drawRange.count!==state.range[1])return false;
  const a=attributes(g);
  return a.length===state.attributes.length&&a.every(([name,value],i)=>{
    const [n,old,version,count]=state.attributes[i];return n===name&&old===value&&version===value.version&&count===value.count;
  });
}

// Explicitly limited to ordinary same-material opaque leaves. No shader
// position overrides, hierarchy mutation, shadows, special draw order,
// object-space material dependencies, or shared semantic identity changes.
function eligible(source,scene){
  const g=source?.geometry,m=source?.material;
  if(!safeOpaqueMesh(source)||!g.index||g.groups.length||source.children.length||source.castShadow||source.receiveShadow||
     source.renderOrder!==0||!source.frustumCulled||source.layers.mask!==1||
     !m.isMeshBasicMaterial||m.envMap||m.lightMap||m.aoMap||
     g.attributes.position.itemSize!==3||g.attributes.position.normalized||
     !(g.attributes.position.array instanceof Float32Array))return false;
  for(let n=source;n&&n!==scene;n=n.parent){
    if(!n.parent||n.isLOD||n.isClippingGroup||n.renderOrder!==0||!n.matrixWorldAutoUpdate)return false;
    if(n.parent===scene)return true;
  }
  return false;
}
function compatibleScene(scene){
  return scene?.isScene&&!scene.overrideMaterial&&scene.onBeforeRender===THREE.Object3D.prototype.onBeforeRender&&
    scene.onAfterRender===THREE.Object3D.prototype.onAfterRender;
}

export class StaticMeshMerge {
  constructor(scene,sources,{maxExtraBytes=32*MiB,maxBatchMeshes=128}={}){
    if(!compatibleScene(scene)||!Array.isArray(sources)||sources.length>4096||
      !Number.isSafeInteger(maxExtraBytes)||maxExtraBytes<0||maxExtraBytes>64*MiB||
      !Number.isSafeInteger(maxBatchMeshes)||maxBatchMeshes<2||maxBatchMeshes>512)throw new Error('STATIC_MERGE_OPTIONS');
    this.scene=scene;this.batches=[];this.closed=false;this.active=false;
    this.maxExtraBytes=maxExtraBytes;this.extraBytes=0;this.lastDrawsSaved=0;this.fallbackBatches=0;
    const groups=new Map(),unique=[...new Set(sources)];
    scene.updateMatrixWorld(true);
    const inverse=scene.matrixWorld.clone().invert();
    for(const source of unique){
      if(!eligible(source,scene)||!source.visible)continue;
      const matrix=inverse.clone().multiply(source.matrixWorld);
      if(!matrix.elements.every(Number.isFinite)||matrix.determinant()<=0)continue;
      const key=source.material.uuid+'|'+keyOf(source.geometry);
      const group=groups.get(key)||[];group.push({source,matrix,state:geometryState(source.geometry)});groups.set(key,group);
    }
    try{
      for(const group of groups.values())for(let start=0;start<group.length;start+=maxBatchMeshes){
        const rows=group.slice(start,start+maxBatchMeshes);if(rows.length<2)continue;
        const estimate=2*rows.reduce((n,row)=>n+geometryBytes(row.source.geometry)+row.source.geometry.index.count*4,0);
        if(this.extraBytes+estimate>maxExtraBytes)continue;
        const clones=[];
        let merged=null;
        try{
          for(const row of rows)clones.push(row.source.geometry.clone().applyMatrix4(row.matrix));
          merged=mergeGeometries(clones,false);
          if(!merged)continue;
          merged.computeBoundingSphere();
          const cost=geometryBytes(merged)*2;
          if(this.extraBytes+cost>maxExtraBytes){merged.dispose();merged=null;continue;}
          const proxy=new THREE.Mesh(merged,rows[0].source.material);proxy.name='AgentScape.StaticMerge';
          this.batches.push({rows,proxy,cost});this.extraBytes+=cost;
          merged=null;
        }finally{for(const g of clones)g.dispose();merged?.dispose();}
      }
    }catch(error){this.dispose();throw error;}
  }
  render(camera,draw){
    if(typeof draw!=='function')throw new TypeError('STATIC_MERGE_DRAW_REQUIRED');
    if(this.closed||this.active||!compatibleScene(this.scene)||camera?.isArrayCamera)return draw();
    this.scene.updateWorldMatrix(true,false);
    const inverse=this.scene.matrixWorld.clone().invert(),matrix=new THREE.Matrix4(),active=[];
    this.active=true;this.lastDrawsSaved=0;this.fallbackBatches=0;
    try{
      for(const batch of this.batches){
        const valid=batch.rows.every(({source,state,matrix:original})=>{
          if(!eligible(source,this.scene)||source.material!==batch.proxy.material||!matches(source.geometry,state)||!visibleInScene(source,camera))return false;
          source.updateWorldMatrix(true,false);
          return matrix.multiplyMatrices(inverse,source.matrixWorld).equals(original);
        });
        if(!valid){this.fallbackBatches++;continue;}
        active.push(batch);
        for(const {source} of batch.rows)source.visible=false;
        this.scene.add(batch.proxy);this.lastDrawsSaved+=batch.rows.length-1;
      }
      return draw();
    }finally{
      for(const batch of active){batch.proxy.removeFromParent();for(const {source} of batch.rows)source.visible=true;}
      this.active=false;
    }
  }
  diagnostics(){return {batches:this.batches.length,sources:this.batches.reduce((n,b)=>n+b.rows.length,0),
    extraBytes:this.extraBytes,maxExtraBytes:this.maxExtraBytes,lastDrawsSaved:this.lastDrawsSaved,fallbackBatches:this.fallbackBatches,closed:this.closed};}
  dispose(){
    if(this.closed)return;
    if(this.active)throw new Error('STATIC_MERGE_ACTIVE');
    this.closed=true;
    for(const b of this.batches){b.proxy.removeFromParent();b.proxy.geometry.dispose();}
    this.batches=[];this.extraBytes=0;
  }
}
