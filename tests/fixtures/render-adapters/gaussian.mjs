import assert from 'node:assert/strict';
import {Object3D,Scene} from 'three';
import {SpzWriter} from '@sparkjsdev/spark';
import {loadGaussianSplatVisual} from 'agentscape3d-gaussian';
const writer=new SpzWriter({numSplats:3,shDegree:0});
for(let i=0;i<3;i++){
  writer.setCenter(i,i*.125,0,0);writer.setAlpha(i,.75);writer.setRgb(i,1,.25,.1);
  writer.setScale(i,.1,.1,.1);writer.setQuat(i,0,0,0,1);
}
const source={format:'spz',data:await writer.finalize()};
const scene=new Scene(), visual=await loadGaussianSplatVisual({source,maxSplats:2});
assert.ok(visual.object instanceof Object3D);
scene.add(visual.object);
assert.equal(visual.object.parent,scene);
assert.equal(visual.sourceSplatCount,3);
assert.equal(visual.splatCount,2);
assert.equal(visual.sampled,true);
const mesh=visual.object.children.find(o=>o.isMesh);
assert.ok(mesh && !mesh.frustumCulled);
let disposals=0;mesh.geometry.addEventListener('dispose',()=>disposals++);
visual.object.removeFromParent();visual.dispose();visual.dispose();
assert.equal(disposals,1);
await assert.rejects(loadGaussianSplatVisual({source,signal:AbortSignal.abort()}),{name:'AbortError'});
await assert.rejects(loadGaussianSplatVisual({source,renderer:{backend:{isWebGLBackend:true}}}),{code:'GAUSSIAN_WEBGPU_REQUIRED'});
console.log('Real SPZ decoded and sampled into a host Three mesh; dispose once, abort and WebGPU guard verified.');
