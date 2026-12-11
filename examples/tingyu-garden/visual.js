// Scene-local utilities: no additional Three.js instance or external assets.
export function batchStaticMeshes(T,root,exclude=new Set()){
  root.updateWorldMatrix(true,true);
  const inverse=root.matrixWorld.clone().invert(), buckets=new Map();
  root.traverse(o=>{
    if(!o.isMesh||o.isInstancedMesh||o.isSkinnedMesh||exclude.has(o)||Array.isArray(o.material)||!o.geometry.attributes.normal||o.material.transparent||o.material.isShaderMaterial)return;
    const key=[o.material.uuid,o.castShadow,o.receiveShadow].join(':');
    if(!buckets.has(key))buckets.set(key,[]);
    buckets.get(key).push(o);
  });
  for(const list of buckets.values()){
    if(list.length<2)continue;
    const first=list[0],geos=list.map(o=>o.geometry.clone().applyMatrix4(inverse.clone().multiply(o.matrixWorld)));
    const vertices=geos.reduce((n,g)=>n+g.attributes.position.count,0),indices=geos.reduce((n,g)=>n+(g.index?.count??g.attributes.position.count),0);
    const pos=new Float32Array(vertices*3),norm=new Float32Array(vertices*3),uv=new Float32Array(vertices*2),index=new Uint32Array(indices);
    let v=0,k=0;
    for(const g of geos){
      const count=g.attributes.position.count;
      pos.set(g.attributes.position.array,v*3);norm.set(g.attributes.normal.array,v*3);
      if(g.attributes.uv)uv.set(g.attributes.uv.array,v*2);
      const n=g.index?.count??count;
      for(let i=0;i<n;i++)index[k++]=v+(g.index?g.index.getX(i):i);
      v+=count;g.dispose();
    }
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.BufferAttribute(pos,3));geo.setAttribute('normal',new T.BufferAttribute(norm,3));geo.setAttribute('uv',new T.BufferAttribute(uv,2));geo.setIndex(new T.BufferAttribute(index,1));geo.computeBoundingSphere();
    const merged=new T.Mesh(geo,first.material);merged.name='Batched '+root.name;merged.castShadow=first.castShadow;merged.receiveShadow=first.receiveShadow;root.add(merged);
    const old=new Set();for(const o of list){o.removeFromParent();old.add(o.geometry)}old.forEach(g=>g.dispose());
  }
}

export function surfaceTexture(T,kind){
  const size=128,data=new Uint8Array(size*size*4);
  const hash=(x,y)=>{const v=Math.sin(x*127.1+y*311.7+kind*91.7)*43758.5453;return v-Math.floor(v)};
  const noise=(x,y)=>{const i=Math.floor(x),j=Math.floor(y),a=x-i,b=y-j,u=a*a*(3-2*a),v=b*b*(3-2*b);return T.MathUtils.lerp(T.MathUtils.lerp(hash(i,j),hash(i+1,j),u),T.MathUtils.lerp(hash(i,j+1),hash(i+1,j+1),u),v)};
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const coarse=noise(x/15,y/15),fine=noise(x/3,y/3);
    const grain=kind===2?Math.sin(y*.52+noise(x/27,y/8)*3)*.5+.5:fine;
    const value=Math.round(178+coarse*43+grain*25+hash(x,y)*9);
    const k=(y*size+x)*4;data[k]=data[k+1]=data[k+2]=value;data[k+3]=255;
  }
  const texture=new T.DataTexture(data,size,size);texture.wrapS=texture.wrapT=T.RepeatWrapping;texture.magFilter=T.LinearFilter;texture.minFilter=T.LinearMipmapLinearFilter;texture.generateMipmaps=true;texture.needsUpdate=true;return texture;
}

export function leafCluster(T,maple=false){
  const pos=[],indices=[];
  for(let i=0;i<7;i++){
    const a=i*2.399963,r=.17+.48*((i*5)%7)/6;
    const center=new T.Vector3(Math.cos(a)*r,Math.sin(i*3.1)*.36,Math.sin(a)*r);
    const q=new T.Quaternion().setFromEuler(new T.Euler(i*.83,a,i*1.3));
    const s=.24+.10*((i*3)%7)/6;
    const outline=maple?[[0,-1],[.25,-.30],[.95,-.48],[.56,.12],[.93,.49],[.28,.43],[0,1.1],[-.28,.43],[-.93,.49],[-.56,.12],[-.95,-.48],[-.25,-.30]]:[[0,-1],[.53,-.52],[.68,.12],[.35,.72],[0,1.08],[-.35,.72],[-.68,.12],[-.53,-.52]];
    const base=pos.length/3;
    pos.push(...new T.Vector3(0,0,.08*s).applyQuaternion(q).add(center).toArray());
    for(const [x,y] of outline)pos.push(...new T.Vector3(x*s,y*s,0).applyQuaternion(q).add(center).toArray());
    for(let j=0;j<outline.length;j++)indices.push(base,base+1+j,base+1+(j+1)%outline.length);
  }
  const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));geo.setIndex(indices);geo.computeVertexNormals();return geo;
}

// Planar reflection: mirrored camera, oblique near clip, cached low-resolution target.
// The pond is hidden during the pass; all renderer state is restored in finally.
export function createPondReflection(T,renderer,water,uniforms){
  const target=new T.WebGLRenderTarget(768,480,{minFilter:T.LinearFilter,magFilter:T.LinearFilter,depthBuffer:true});
  const mirror=new T.PerspectiveCamera(),normal=new T.Vector3(),origin=new T.Vector3(),position=new T.Vector3(),direction=new T.Vector3(),up=new T.Vector3(),plane=new T.Plane(),clip=new T.Vector4(),q=new T.Vector4(),rotation=new T.Matrix4();
  const bias=new T.Matrix4().set(.5,0,0,.5,0,.5,0,.5,0,0,.5,.5,0,0,0,1);
  let dirty=true,lastSignature='',count=0;
  uniforms.reflectionMap.value=target.texture;
  function render(scene,camera){
    camera.updateMatrixWorld();water.updateWorldMatrix(true,false);water.getWorldPosition(origin);
    normal.set(0,0,1).transformDirection(water.matrixWorld);
    camera.getWorldPosition(position);
    if(position.clone().sub(origin).dot(normal)<=0){uniforms.reflectionReady.value=0;dirty=true;return;}
    const signature=[renderer.domElement.width,renderer.domElement.height,...camera.matrixWorld.elements,...camera.projectionMatrix.elements,...water.matrixWorld.elements].map(v=>v.toFixed(4)).join(',');
    if(!dirty&&signature===lastSignature)return;
    const w=renderer.domElement.width,h=renderer.domElement.height,scale=Math.min(1,960/Math.max(w,h));
    const rw=Math.max(1,Math.round(w*scale)),rh=Math.max(1,Math.round(h*scale));
    if(target.width!==rw||target.height!==rh)target.setSize(rw,rh);
    mirror.position.copy(position).sub(origin).reflect(normal).add(origin);
    camera.getWorldDirection(direction);direction.reflect(normal);
    rotation.extractRotation(camera.matrixWorld);up.set(0,1,0).applyMatrix4(rotation).reflect(normal);
    mirror.up.copy(up);mirror.lookAt(mirror.position.clone().add(direction));mirror.far=camera.far;mirror.updateMatrixWorld();
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    uniforms.reflectionMatrix.value.copy(bias).multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);
    plane.setFromNormalAndCoplanarPoint(normal,origin).applyMatrix4(mirror.matrixWorldInverse);
    clip.set(plane.normal.x,plane.normal.y,plane.normal.z,plane.constant);
    const e=mirror.projectionMatrix.elements;
    q.set((Math.sign(clip.x)+e[8])/e[0],(Math.sign(clip.y)+e[9])/e[5],-1,(1+e[10])/e[14]);
    const dot=clip.dot(q);if(Math.abs(dot)<1e-6)return;
    clip.multiplyScalar(2/dot);e[2]=clip.x;e[6]=clip.y;e[10]=clip.z+1-.003;e[14]=clip.w;
    mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
    const previous=renderer.getRenderTarget(),shadow=renderer.shadowMap.autoUpdate,xr=renderer.xr.enabled,visible=water.visible;
    try{water.visible=false;renderer.xr.enabled=false;renderer.shadowMap.autoUpdate=count===0&&shadow;renderer.setRenderTarget(target);renderer.clear();renderer.render(scene,mirror);uniforms.reflectionReady.value=1;count++;dirty=false;lastSignature=signature;}
    finally{renderer.setRenderTarget(previous);renderer.shadowMap.autoUpdate=shadow;renderer.xr.enabled=xr;water.visible=visible;}
  }
  return {render,invalidate(){dirty=true},dispose(){target.dispose()},get passes(){return count}};
}
