import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { attach } from '../../sdk/engine/src/index.ts';
const width=960,height=540;
const stats=values=>{
  const sorted=values.toSorted((a,b)=>a-b);
  return sorted.length?{p50:sorted[Math.ceil(sorted.length*.5)-1],p95:sorted[Math.ceil(sorted.length*.95)-1],max:sorted.at(-1)}:null;
};
const raf=()=>new Promise(requestAnimationFrame);
export async function measure(count,mode){
  if(![100,500,1000].includes(count)||!['static','batched'].includes(mode)&&count>100)throw Error('BENCHMARK_BUDGET');
  const renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
  renderer.setPixelRatio(1);renderer.setSize(width,height);
  document.body.appendChild(renderer.domElement);
  const gl=renderer.getContext(),debug=gl.getExtension('WEBGL_debug_renderer_info');
  const adapter=debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);
  if(!/NVIDIA.*RTX 4060/i.test(adapter)||/swiftshader|software/i.test(adapter)){
    renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();
    throw Error('RTX4060 hardware not verified: '+adapter);
  }
  const timer=gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const scene=new THREE.Scene(), camera=new THREE.OrthographicCamera(-60*width/height,60*width/height,60,-60,.1,400);
  camera.position.set(0,90,100); camera.lookAt(0,0,0);
  scene.add(new THREE.HemisphereLight(0xffffff,0xdedede,2),new THREE.DirectionalLight(0xffffff,2));
  const loader=new GLTFLoader(), [cabinet,robot]=await Promise.all(['cabinet.glb','agent-robot.glb'].map(name=>loader.loadAsync('/assets/'+name)));
  const roots=[],mixers=[],dynamic=[],queries=[],batches=[],hidden=[];
  let world;
  try {
    world=await attach(scene,{camera,renderer,autoStart:false,colliders:mode==='physics'?[{shape:'box',halfExtents:[80,.1,80],position:[0,-.1,0]}]:[]});
    const buildAt=performance.now();
    for(let i=0;i<count;i++){
      const source=i%4===3?robot:cabinet,root=clone(source.scene);
      root.position.set((i%32-15.5)*3,mode==='physics'&&i%10===0?1:0,(Math.floor(i/32)-15.5)*3);
      scene.add(root);
      const physics=mode==='physics'&&i%10===0?{body:'dynamic',colliders:[{shape:'box',halfExtents:[.85,1,.36],translation:[0,1,0]}]}:undefined;
      world.register(root,{id:'item-'+i,...physics?{physics}:{}});
      if(physics)dynamic.push(root);
      if(mode==='animated'&&source.animations.length){
        const mixer=new THREE.AnimationMixer(root);mixer.clipAction(source.animations[0]).play();mixers.push(mixer);
      }
      roots.push(root);
    }
    const buildMs=performance.now()-buildAt;
    if(world.find({scope:'native'}).length!==count)throw Error('ROOTS_NOT_REGISTERED');
    let meshes=0,skinnedMeshes=0,sourceTriangles=0;
    for(const root of roots)root.traverse(o=>{if(o.isMesh){meshes++;skinnedMeshes+=Number(!!o.isSkinnedMesh);
      sourceTriangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;}});
    const image=new Uint8Array(width*height*4), reference=new Uint8Array(image.length);
    let pixelComparison=null,batchBuildMs=null;
    if(mode==='batched'){
      // Explicit static fixture-only instancing. Never infer that arbitrary
      // native objects are immutable or replace their registration/identity.
      renderer.render(scene,camera);gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,reference);
      const at=performance.now(),groups=new Map();
      scene.updateMatrixWorld(true);
      for(let i=0;i<roots.length;i++)if(i%4!==3){
        const root=roots[i];
        root.traverse(o=>{if(o.isMesh){
          if(o.isSkinnedMesh||Array.isArray(o.material)||o.geometry.groups.length>1||
             o.material.transparent||o.castShadow||o.receiveShadow||Object.keys(o.geometry.morphAttributes).length)
            throw Error('FIXTURE_NOT_STATIC_OPAQUE');
          const key=o.geometry.uuid+'|'+o.material.uuid;
          const group=groups.get(key)||[];group.push(o);groups.set(key,group);
        }});
        hidden.push(root);root.visible=false;
      }
      for(const meshes of groups.values()){
        const batch=new THREE.InstancedMesh(meshes[0].geometry,meshes[0].material,meshes.length);
        for(let i=0;i<meshes.length;i++)batch.setMatrixAt(i,meshes[i].matrixWorld);
        batch.instanceMatrix.needsUpdate=true;batch.computeBoundingSphere();
        scene.add(batch);batches.push(batch);
      }
      batchBuildMs=performance.now()-at;
      if(world.find({scope:'native'}).length!==count||roots.some((root,i)=>world.get('item-'+i)!==root))
        throw Error('BATCH_CHANGED_IDENTITY');
    }
    const intervals=[],cpu=[],simulation=[],gpu=[],drawCalls=[],triangles=[];
    let previous,disjointSamples=0;
    const steps=90,warmup=30,firstY=dynamic[0]?.position.y;
    const collect=()=>{
      if(!timer)return;
      const disjoint=gl.getParameter(timer.GPU_DISJOINT_EXT);
      if(disjoint){disjointSamples++;while(queries.length)gl.deleteQuery(queries.shift());return;}
      while(queries.length&&gl.getQueryParameter(queries[0],gl.QUERY_RESULT_AVAILABLE)){
        const q=queries.shift();gpu.push(gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6);gl.deleteQuery(q);
      }
    };
    for(let i=0;i<steps;i++){
      const stamp=await raf();
      if(i>=warmup&&previous!==undefined)intervals.push(stamp-previous);
      previous=stamp;
      collect();
      const t=performance.now();
      if(mode==='physics')world.step();
      for(const mixer of mixers)mixer.update(1/60);
      const split=performance.now();
      const q=timer&&i>=warmup&&queries.length<20?gl.createQuery():null;
      if(q)gl.beginQuery(timer.TIME_ELAPSED_EXT,q);
      renderer.render(scene,camera);
      if(q){gl.endQuery(timer.TIME_ELAPSED_EXT);queries.push(q);}
      const end=performance.now();
      if(i>=warmup){cpu.push(end-split);simulation.push(split-t);
        drawCalls.push(renderer.info.render.calls);triangles.push(renderer.info.render.triangles);}
    }
    // A one-time readback after the measurement window confirms rendered output,
    // without synchronizing every measured frame.

    renderer.render(scene,camera);gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,image);
    if(mode==='batched'){
      let maxDelta=0,pixelDiff=0,overTwo=0,silhouetteDiff=0;
      for(let i=0;i<image.length;i+=4){
        let d=0;for(let j=0;j<4;j++)d=Math.max(d,Math.abs(image[i+j]-reference[i+j]));
        maxDelta=Math.max(maxDelta,d);pixelDiff+=Number(d!==0);overTwo+=Number(d>2);
        silhouetteDiff+=Number(Boolean(image[i]||image[i+1]||image[i+2])!==Boolean(reference[i]||reference[i+1]||reference[i+2]));
      }
      pixelComparison={pixelDiff,maxDelta,overTwo,silhouetteDiff};
      if(overTwo>width*height*.001||silhouetteDiff>width*height*.0005||
         renderer.info.render.triangles!==sourceTriangles)throw Error('BATCH_VISUAL_CHANGED '+JSON.stringify(pixelComparison));
    }
    let pixels=0;for(let i=0;i<image.length;i+=4)if(image[i]||image[i+1]||image[i+2])pixels++;
    for(let i=0;i<10&&queries.length;i++){await raf();collect();}
    if(!pixels||!drawCalls.every(n=>n>0)||gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw Error('INVALID_GPU_OUTPUT');
    if(dynamic.length&&dynamic[0].position.y===firstY)throw Error('PHYSICS_NOT_ADVANCING');
    return {count,mode,adapter,three:THREE.REVISION,width,height,buildMs,meshes,skinnedMeshes,sourceTriangles,
      animationClips:robot.animations.map(c=>c.name),mixers:mixers.length,dynamic:dynamic.length,firstY:firstY??null,lastY:dynamic[0]?.position.y??null,
      pixels,pixelComparison,batchBuildMs,batches:batches.length,warmup,frames:intervals.length,fps:1000*intervals.length/intervals.reduce((a,b)=>a+b,0),
      intervals:stats(intervals),renderCPU:stats(cpu),simulation:stats(simulation),drawCalls:stats(drawCalls),triangles:stats(triangles),
      gpuTimerAvailable:!!timer,gpuSamples:gpu.length,disjointSamples,gpuMs:stats(gpu),
      raw:{intervals,cpu,simulation,gpu,drawCalls,triangles}};
  } finally {
    for(const q of queries)gl.deleteQuery(q);
    for(const mixer of mixers)mixer.stopAllAction();
    for(const batch of batches){batch.removeFromParent();batch.dispose();} for(const root of hidden)root.visible=true; world?.close();for(const root of roots)root.removeFromParent();
    const geometry=new Set(),material=new Set(),textures=new Set();
    for(const source of [cabinet,robot])source.scene.traverse(o=>{if(o.isMesh){geometry.add(o.geometry);
      for(const m of Array.isArray(o.material)?o.material:[o.material]){material.add(m);for(const v of Object.values(m))if(v?.isTexture)textures.add(v);}}});
    for(const g of geometry)g.dispose();for(const m of material)m.dispose();for(const t of textures)t.dispose();
    renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();scene.clear();
  }
}
