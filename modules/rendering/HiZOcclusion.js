import * as THREE from 'three/webgpu';
import { Fn, If, float, globalId, ivec2, storage, textureLoad, uint, vec2, vec3, vec4 } from 'three/tsl';

// Conventional WebGPU depth: near=0, far=1. Missing samples are far, not
// zero. Ceil-sized levels ensure odd-sized viewports never lose coverage.
export function depthPyramidLayout(width,height){
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1)
    throw new RangeError('HIZ_INVALID_SIZE');
  const levels=[];let offset=0,scale=1;
  do{
    width=Math.ceil(width/2);height=Math.ceil(height/2);scale*=2;
    levels.push({width,height,offset,scale});offset+=width*height;
  }while(width>1||height>1);
  return {levels,count:offset};
}

export function buildDepthPyramid(depth,width,height){
  if(depth.length!==width*height)throw new RangeError('HIZ_INVALID_DEPTH');
  const layout=depthPyramidLayout(width,height),data=new Float32Array(layout.count);
  let previous={width,height,offset:0},input=depth;
  for(const level of layout.levels){
    for(let y=0;y<level.height;y++)for(let x=0;x<level.width;x++){
      let far=0;
      for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
        const xx=x*2+dx,yy=y*2+dy;
        const d=xx<previous.width&&yy<previous.height?input[previous.offset+yy*previous.width+xx]:1;
        far=Math.max(far,Number.isFinite(d)&&d>=0&&d<=1?d:1);
      }
      data[level.offset+y*level.width+x]=far;
    }
    previous=level;input=data;
  }
  return {...layout,data,width,height};
}

// Rect is in pixel coordinates (top-left origin). Expand by two pixels and
// require the entire rectangle to be covered by strictly closer depth.
export function isDepthRectOccluded(pyramid,rect,nearest,bias=0.0001){
  if(!Number.isFinite(nearest)||nearest<=0||nearest>1||rect.length!==4||!rect.every(Number.isFinite)||
    rect[0]>rect[2]||rect[1]>rect[3])return false;
  const [x0,y0,x1,y1]=[Math.floor(rect[0]-2),Math.floor(rect[1]-2),Math.ceil(rect[2]+2),Math.ceil(rect[3]+2)];
  if(x0<0||y0<0||x1>=pyramid.width||y1>=pyramid.height)return false;
  const level=pyramid.levels.find(l=>x1-x0<=l.scale&&y1-y0<=l.scale);
  if(!level)return false;
  let far=0;
  for(const y of [Math.floor(y0/level.scale),Math.floor(y1/level.scale)])
    for(const x of [Math.floor(x0/level.scale),Math.floor(x1/level.scale)])
      far=Math.max(far,pyramid.data[level.offset+y*level.width+x]);
  return nearest>far+bias;
}

const before=THREE.Object3D.prototype.onBeforeRender,after=THREE.Object3D.prototype.onAfterRender;
export function safeOpaqueMesh(mesh,{allowInstanced=false}={}){
  const g=mesh?.geometry,m=mesh?.material;
  return Boolean(mesh?.isMesh&&(!mesh.isInstancedMesh||allowInstanced)&&!mesh.isSkinnedMesh&&!mesh.isBatchedMesh&&
    mesh.matrixWorldAutoUpdate!==false&&mesh.onBeforeRender===before&&mesh.onAfterRender===after&&
    g?.attributes.position&&!g.indirect&&!g.isInstancedBufferGeometry&&!Object.keys(g.morphAttributes).length&&
    !mesh.morphTargetInfluences&&g.drawRange.start===0&&g.drawRange.count>=(g.index?.count??g.attributes.position.count)&&
    !Object.values(g.attributes).some(a=>a.isInstancedBufferAttribute||a.isStorageBufferAttribute||a.isInterleavedBufferAttribute)&&
    m&&!Array.isArray(m)&&(m.isMeshStandardMaterial||m.isMeshBasicMaterial)&&!m.isNodeMaterial&&m.visible&&
    !m.transparent&&m.opacity===1&&!(m.transmission>0)&&!m.wireframe&&!m.displacementMap&&!m.alphaHash&&
    !m.alphaMap&&!m.alphaToCoverage&&!m.alphaTest&&!m.polygonOffset&&!m.stencilWrite&&!m.clippingPlanes?.length&&
    m.colorWrite&&m.depthWrite&&m.depthTest&&m.depthFunc===THREE.LessEqualDepth&&m.blending===THREE.NormalBlending&&
    m.onBeforeCompile===THREE.Material.prototype.onBeforeCompile);
}

export function visibleInScene(mesh,camera){
  if(!mesh.parent||!camera.layers.test(mesh.layers))return false;
  let node=mesh;
  while(node){
    if(!node.visible||node.isLOD||node.isClippingGroup)return false;
    if(!node.parent)return node.isScene&&!node.overrideMaterial&&node.onBeforeRender===before&&node.onAfterRender===after;
    node=node.parent;
  }
  return false;
}

// A snapshot compares only inputs that can affect the conservative depth
// pass. Reference + attribute versions are required, not just camera pose.
export function depthStateMatches(a,b){
  return Boolean(a&&b&&a.length===b.length&&a.every((v,i)=>v===b[i]));
}

// GPU-only pyramid: reuse only if the depth-producing state is unchanged.

export class HiZOcclusion {
  constructor(renderer,occluders=[]){
    this.renderer=renderer;this.occluders=[...new Set(occluders)];
    this.scene=new THREE.Scene();this.proxies=new Map();this.target=null;this.passes=[];
    this.size=new THREE.Vector2();this.frames=0;this.reusedFrames=0;this.revision=0;
    this.activeOccluders=0;this.disposed=false;this.lastState=null;
    this.frustum=new THREE.Frustum();this.viewProjection=new THREE.Matrix4();
  }
  resize(width,height){
    if(this.target?.width===width&&this.target?.height===height)return true;
    this.releasePyramid();
    const layout=depthPyramidLayout(width,height),limits=this.renderer.backend.device.limits;
    if(layout.count*4>Math.min(limits.maxStorageBufferBindingSize,limits.maxBufferSize)||
      Math.max(width,height)>limits.maxTextureDimension2D||limits.maxComputeInvocationsPerWorkgroup<64||
      limits.maxComputeWorkgroupSizeX<8||limits.maxComputeWorkgroupSizeY<8||
      Math.ceil(width/16)>limits.maxComputeWorkgroupsPerDimension||Math.ceil(height/16)>limits.maxComputeWorkgroupsPerDimension)return false;
    this.layout={...layout,width,height};
    const depth=new THREE.DepthTexture(width,height);
    this.target=new THREE.RenderTarget(width,height,{depthTexture:depth,samples:0,depthBuffer:true});
    this.buffer=new THREE.StorageBufferAttribute(layout.count,1);
    const values=storage(this.buffer,'float',layout.count);
    let previous={width,height,offset:0};
    for(const [i,level] of layout.levels.entries()){
      const src=previous;
      const pass=Fn(()=>{
        const x=globalId.x,y=globalId.y;
        If(x.lessThan(uint(level.width)).and(y.lessThan(uint(level.height))),()=>{
          const far=float(0).toVar();
          for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
            const xx=x.mul(2).add(dx),yy=y.mul(2).add(dy);
            const d=float(1).toVar();
            If(xx.lessThan(uint(src.width)).and(yy.lessThan(uint(src.height))),()=>{
              d.assign(i===0?textureLoad(depth,ivec2(xx,yy)):values.element(uint(src.offset).add(yy.mul(src.width)).add(xx)));
            });
            far.assign(far.max(d));
          }
          values.element(uint(level.offset).add(y.mul(level.width)).add(x)).assign(far);
        });
      })().compute([Math.ceil(level.width/8),Math.ceil(level.height/8),1],[8,8,1]).setName('agentscape-hiz-'+i);
      this.passes.push(pass);previous=level;
    }
    return true;
  }
  prepare(camera){
    const r=this.renderer;this.activeOccluders=0;
    if(this.disposed||!this.occluders.length||r.backend?.isWebGPUBackend!==true||
      r.reversedDepthBuffer||r.logarithmicDepthBuffer||camera.reversedDepth||camera.isArrayCamera||r.xr?.isPresenting||
      r.getRenderObjectFunction?.()||r.getScissorTest?.()||r.clippingPlanes?.length){this.lastState=null;return false;}
    camera.updateWorldMatrix(true,false);
    this.viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewProjection,r.coordinateSystem,camera.reversedDepth);
    const state=[...camera.projectionMatrix.elements,...camera.matrixWorldInverse.elements,camera.layers.mask];
    for(const source of this.occluders){
      let proxy=this.proxies.get(source);
      if(!safeOpaqueMesh(source)||!visibleInScene(source,camera)){
        if(proxy)proxy.visible=false;continue;
      }
      source.updateWorldMatrix(true,false);
      if(source.frustumCulled&& !this.frustum.intersectsObject(source)){
        if(proxy)proxy.visible=false;continue;
      }
      const g=source.geometry;
      state.push(source,g,g.index,g.index?.version,g.drawRange.start,g.drawRange.count,source.material.side,
        ...source.matrixWorld.elements);
      for(const [key,a] of Object.entries(g.attributes))state.push(key,a,a.version);
      if(!proxy){
        proxy=new THREE.Mesh(source.geometry,new THREE.MeshBasicMaterial({colorWrite:false}));
        proxy.matrixAutoUpdate=false;proxy.frustumCulled=false;
        this.proxies.set(source,proxy);this.scene.add(proxy);
      }
      proxy.geometry=source.geometry;proxy.material.side=source.material.side;
      proxy.matrix.copy(source.matrixWorld);proxy.matrixWorldNeedsUpdate=true;
      proxy.layers.mask=camera.layers.mask;proxy.visible=true;this.activeOccluders++;
    }
    if(!this.activeOccluders){this.lastState=null;return false;}
    r.getDrawingBufferSize(this.size);
    if(!this.resize(this.size.x,this.size.y)){this.lastState=null;return false;}
    state.push(this.size.x,this.size.y);
    if(depthStateMatches(this.lastState,state)){this.reusedFrames++;return true;}
    this.lastState=null;
    const previous={target:r.getRenderTarget(),face:r.getActiveCubeFace(),mip:r.getActiveMipmapLevel(),mrt:r.getMRT(),
      clear:r.autoClear,color:r.autoClearColor,depth:r.autoClearDepth,stencil:r.autoClearStencil,
      clearDepth:r.getClearDepth(),shadow:r.shadowMap.enabled,opaque:r.opaque,transparent:r.transparent};
    try{
      r.setRenderTarget(this.target);r.setMRT(null);
      r.autoClear=r.autoClearColor=r.autoClearDepth=true;r.setClearDepth(1);
      r.shadowMap.enabled=false;r.opaque=true;r.transparent=false;
      r.render(this.scene,camera);
      r.compute(this.passes);
      this.frames++;this.revision++;this.lastState=state;return true;
    }finally{
      r.setRenderTarget(previous.target,previous.face,previous.mip);r.setMRT(previous.mrt);
      r.autoClear=previous.clear;r.autoClearColor=previous.color;r.autoClearDepth=previous.depth;
      r.autoClearStencil=previous.stencil;r.setClearDepth(previous.clearDepth);
      r.shadowMap.enabled=previous.shadow;r.opaque=previous.opaque;r.transparent=previous.transparent;
    }
  }
  // Build the shader with constant mip layout. Near-plane crossings,
  // off-viewport bounds and ambiguous equality are always retained.
  occluded(clip,center,extent){
    const {width,height,levels,count}=this.layout,values=storage(this.buffer,'float',count).toReadOnly();
    const low=vec2(1e20).toVar(),high=vec2(-1e20).toVar(),nearest=float(1).toVar(),valid=uint(1).toVar();
    for(const x of [-1,1])for(const y of [-1,1])for(const z of [-1,1]){
      const p=clip.mul(vec4(center.add(extent.mul(vec3(x,y,z))),1)).toVar();
      If(p.w.greaterThan(0.00001).and(p.z.greaterThan(0)).and(p.z.lessThanEqual(p.w)),()=>{
        const ndc=p.xyz.div(p.w).toVar();
        const pixel=vec2(ndc.x.mul(.5).add(.5).mul(width),ndc.y.mul(-.5).add(.5).mul(height)).toVar();
        low.assign(low.min(pixel));high.assign(high.max(pixel));nearest.assign(nearest.min(ndc.z));
      }).Else(()=>{valid.assign(0);});
    }
    low.assign(low.sub(2).floor());high.assign(high.add(2).ceil());
    const result=uint(0).toVar(),chosen=uint(0).toVar();
    If(valid.equal(1).and(low.x.greaterThanEqual(0)).and(low.y.greaterThanEqual(0))
      .and(high.x.lessThan(width)).and(high.y.lessThan(height)),()=>{
      const span=high.sub(low).toVar();
      for(const level of levels){
        If(chosen.equal(0).and(span.x.lessThanEqual(level.scale)).and(span.y.lessThanEqual(level.scale)),()=>{
          chosen.assign(1);
          const x0=uint(low.x.div(level.scale).floor()),y0=uint(low.y.div(level.scale).floor());
          const x1=uint(high.x.div(level.scale).floor()),y1=uint(high.y.div(level.scale).floor());
          const far=float(0).toVar();
          for(const yy of [y0,y1])for(const xx of [x0,x1])
            far.assign(far.max(values.element(uint(level.offset).add(yy.mul(level.width)).add(xx))));
          If(nearest.greaterThan(far.add(.0001)),()=>{result.assign(1);});
        });
      }
    });
    return result.equal(1);
  }
  releasePyramid(){
    this.lastState=null;for(const pass of this.passes)pass.dispose();this.passes=[];
    this.buffer?.dispose();this.buffer=null;this.target?.dispose();this.target=null;this.layout=null;
  }
  diagnostics(){return {frames:this.frames,reusedFrames:this.reusedFrames,revision:this.revision,activeOccluders:this.activeOccluders,levels:this.layout?.levels.length??0,pyramidBytes:(this.layout?.count??0)*4};}
  dispose(){if(this.disposed)return;this.disposed=true;this.releasePyramid();for(const p of this.proxies.values())p.material.dispose();this.proxies.clear();this.scene.clear();}
}
