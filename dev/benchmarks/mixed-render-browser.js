import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

export async function run(count, mode = 'render-only', capture) {
  const renderer = new THREE.WebGLRenderer({antialias:false});
  const width=640, height=360;
  renderer.setSize(width,height);
  const gl=renderer.getContext(), dbg=gl.getExtension('WEBGL_debug_renderer_info');
  const adapter=dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  const scene=new THREE.Scene(), camera=new THREE.OrthographicCamera(-1,1,1,-1,.1,500);
  const asset=await new GLTFLoader().loadAsync('/assets/cabinet.glb');
  const box=new THREE.BoxGeometry(), mat=new THREE.MeshStandardMaterial({color:0xaabbee});
  const grid=Math.ceil(Math.sqrt(count)), range=grid*1.65;
  camera.left=-range*width/height; camera.right=-camera.left;
  camera.top=range; camera.bottom=-range; camera.updateProjectionMatrix();
  camera.position.set(0,320,155); camera.lookAt(0,0,0);
  scene.add(new THREE.HemisphereLight(0xffffff,0xcccccc,2));
  const target=new THREE.WebGLRenderTarget(width,height), pixel=new Uint8Array(4);
  const kinetic=mode.endsWith('-physics'), dense=mode.startsWith('dense-'), pairs=[];
  const instanced=mode==='dense-instanced', batches=[];
  // Two static draw batches for this fixture only. No production culling, picking or physics changes.
  if(instanced) asset.scene.traverse(node=>{
    if(node.isMesh) {
      const batch=new THREE.InstancedMesh(node.geometry,node.material,count);
      batches.push(batch);
      scene.add(batch);
    }
  });
  const backend=kinetic ? await new (await import('../../modules/physics/RapierPhysicsBackend.js')).RapierPhysicsBackend().init() : null;
  const physics=backend?.createWorld();
  try {
    if(physics) {
      const floor=backend.createBody(physics,{type:'fixed',position:[0,-.5,0]});
      backend.createColliders(physics,floor,[{shape:'box',halfExtents:[160,.5,160]}]);
    }
    for(let i=0;i<count;i++) {
      const object=dense || i%4===0 ? asset.scene.clone(true) : i%4===1 ? new THREE.Group() : new THREE.Mesh(box,mat);
      object.position.set((i%grid-grid/2)*3,0,(Math.floor(i/grid)-grid/2)*3);
      if(kinetic && (dense || i%4===0)) {
        object.position.y=1.5;
        const body=backend.createBody(physics,{type:'dynamic',position:object.position.toArray(),canSleep:false});
        backend.createColliders(physics,body,[{shape:'box',halfExtents:[.5,.5,.5]}],{mass:1});
        pairs.push([body,object]);
      }
      if(instanced) {
        object.updateWorldMatrix(true,true);
        let part=0;
        object.traverse(node=>{ if(node.isMesh) batches[part++].setMatrixAt(i,node.matrixWorld); });
      } else scene.add(object);
    }
    for(const batch of batches) batch.instanceMatrix.needsUpdate=true;
    renderer.setRenderTarget(target);
    const times=[], combined=[], steps=[], sync=[], interval=[]; let previous=null;
    for(let i=0;i<29;i++) {
      const stamp=await new Promise(requestAnimationFrame);
      if(previous!==null && i>=5) interval.push(stamp-previous);
      previous=stamp;
      const frameStart=performance.now();
      if(physics) backend.step(physics,1/60);
      const simEnd=performance.now();
      for(const [body,object] of pairs) {
        object.position.copy(body.translation());
        object.quaternion.copy(body.rotation());
      }
      const start=performance.now();
      renderer.render(scene,camera);
      renderer.readRenderTargetPixels(target,0,0,1,1,pixel); // synchronous GPU readback
      if(i>=5) {
        const end=performance.now();
        times.push(end-start); combined.push(end-frameStart);
        steps.push(simEnd-frameStart); sync.push(start-simEnd);
      }
    }
    const {calls,triangles}=renderer.info.render;
    const image=new Uint8Array(width*height*4);
    renderer.readRenderTargetPixels(target,0,0,width,height,image);
    let pixels=0; for(let i=0;i<image.length;i+=4) if(image[i]||image[i+1]||image[i+2]) pixels++;
    if(calls!==(instanced?2:dense?count*2:count) || pixels===0 || gl.isContextLost()) throw Error('Missing draws or invalid rendered image');
    capture?.(image);
    if(physics && (physics.bodies.len()!==pairs.length+1 || !pairs.every(([,o])=>o.position.y>.2 && o.position.y<.8))) {
      throw Error('Unverified body count or fixed-step motion');
    }
    function stats(xs){ xs.sort((a,b)=>a-b); return {p50:xs[11],p95:xs[22],max:xs[23]}; }
    return {mode,count,width,height,adapter,dynamicBodies:pairs.length,drawCalls:calls,triangles,nonBlackPixels:pixels,warmup:5,measured:times.length,
      renderAndReadbackMs:stats(times), rafIntervalMs:stats(interval),
      ...(kinetic ? {physicsStepMs:stats(steps),copyPosesMs:stats(sync),stepSyncRenderReadbackMs:stats(combined)} : {})};
  } finally {
    for(const batch of batches) batch.dispose();
    backend?.dispose(physics); target.dispose(); box.dispose(); mat.dispose();
    asset.scene.traverse(o=>{if(o.isMesh){o.geometry.dispose();o.material.dispose();}});
    renderer.dispose(); renderer.forceContextLoss();
  }
}

// Compare exact camera, shared meshes/materials and all 640x360 RGBA pixels.
export async function compareStaticDense(count, batchedFirst = false) {
  let baseline, candidate, normal, batched;
  const reference=async()=>{normal=await run(count,'dense-static',pixels=>{baseline=pixels;});};
  const instances=async()=>{batched=await run(count,'dense-instanced',pixels=>{candidate=pixels;});};
  for(const measure of batchedFirst ? [instances,reference] : [reference,instances]) await measure();
  let differing=0, overTwo=0, maskDiff=0, maxChannelDelta=0, absoluteError=0;
  for(let i=0;i<baseline.length;i+=4) {
    let d=0;
    for(let c=0;c<4;c++) {
      const delta=Math.abs(baseline[i+c]-candidate[i+c]);
      absoluteError+=delta; d=Math.max(d,delta);
    }
    if(d>0) differing++; if(d>2) overTwo++;
    maxChannelDelta=Math.max(maxChannelDelta,d);
    const ink=p=>Boolean(p[i] || p[i+1] || p[i+2]);
    if(ink(baseline)!==ink(candidate)) maskDiff++;
  }
  const pixels=baseline.length/4;
  const comparison={pixels,differingPixels:differing,pixelsOverTwo:overTwo,silhouetteDiff:maskDiff,
    maxChannelDelta,meanAbsoluteChannelError:absoluteError/baseline.length};
  if(normal.triangles!==batched.triangles || overTwo>pixels*.001 || maskDiff>pixels*.0005)
    throw Error('Static instancing changed the rendered fixture: '+JSON.stringify(comparison));
  return {normal,batched,comparison};
}
