import {describe,it,expect} from 'vitest';
import * as THREE from 'three';
import {buildStaticClusterIndex} from '../../dev/experiments/world/gpu-static-cluster-index.mjs';
import {visibleStaticInstanceIndices} from '../../modules/rendering/GpuStaticInstances.js';
function bounds(n){
 const a=new Float32Array(n*8);let seed=123;
 const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
 for(let i=0;i<n;i++){for(let k=0;k<3;k++){a[i*8+k]=(random()-.5)*200;a[i*8+4+k]=random()*3+.01;}}return a;
}
function check(data,index,frustum){
 const groups=new Uint32Array(index.groups),result=index.select(frustum,groups),indices=new Set();
 for(let g=0;g<result.count;g++)for(let j=groups[g]*index.clusterSize;j<Math.min(data.length/8,(groups[g]+1)*index.clusterSize);j++)indices.add(index.order[j]);
 const exact=visibleStaticInstanceIndices(data,frustum);
 expect(exact.every(i=>indices.has(i))).toBe(true);
 const reduced=[...indices].filter(i=>visibleStaticInstanceIndices(data.subarray(i*8,i*8+8),frustum).length).sort((a,b)=>a-b);
 expect(reduced).toEqual(exact);return result;
}
describe('conservative static cluster hierarchy',()=>{
 it('keeps exact visible set across shuffled bounds, nonuniform source transforms and moving cameras',()=>{
  const a=bounds(8195),index=buildStaticClusterIndex(a),camera=new THREE.PerspectiveCamera(45,1.5,.1,100);
  expect(new Set(index.order).size).toBe(8195);let skipped=0;
  for(let i=0;i<25;i++){camera.position.set(Math.sin(i*.3)*45,10,Math.cos(i*.3)*45);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
   const clip=new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(new THREE.Matrix4().makeScale(2,.7,1.2));
   const f=new THREE.Frustum().setFromProjectionMatrix(clip);
   skipped+=index.groups-check(a,index,f).count;
  }expect(skipped).toBeGreaterThan(0);
 });
 it('handles full visibility, empty, degenerate and partial last cluster',()=>{
  const a=new Float32Array(257*8);for(let i=0;i<257;i++)a[i*8+4]=a[i*8+5]=a[i*8+6]=1;
  const index=buildStaticClusterIndex(a),frustum=new THREE.Frustum(...Array.from({length:6},()=>new THREE.Plane(new THREE.Vector3(1,0,0),10)));
  expect(check(a,index,frustum).count).toBe(2);frustum.planes[0].constant=-10;expect(check(a,index,frustum).count).toBe(0);
  frustum.planes[0].constant=-1;expect(check(a,index,frustum).count).toBe(2);
  expect(buildStaticClusterIndex(new Float32Array()).select(frustum,new Uint32Array()).count).toBe(0);
 });
 it('rejects invalid bounds and preserves conservative tangent/large-coordinate cases',()=>{
  const a=bounds(257);a[0]=Infinity;expect(()=>buildStaticClusterIndex(a)).toThrow('INVALID_CLUSTER_BOUNDS');
  a[0]=1e8;a[4]=10;const f=new THREE.Frustum(...Array.from({length:6},()=>new THREE.Plane(new THREE.Vector3(1,0,0),-1e8-10)));
  check(a,buildStaticClusterIndex(a),f);
 });
});

it('preserves spatial locality for shallow terrain without exaggerating height variations',()=>{
 const n=10000,a=new Float32Array(n*8);
 for(let i=0;i<n;i++){const j=i*8;a[j]=i%100-50;a[j+1]=Math.sin(i*.13)*.08;a[j+2]=Math.floor(i/100)-50;a[j+4]=a[j+5]=a[j+6]=.32;}
 const camera=new THREE.PerspectiveCamera(50,16/9,.1,3000);
 camera.position.set(0,9,6);camera.lookAt(0,0,2);camera.updateMatrixWorld();
 const f=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
 const axis=check(a,buildStaticClusterIndex(a,64,'axis'),f),iso=check(a,buildStaticClusterIndex(a,64,'isotropic'),f);
 expect(iso.candidates).toBeLessThan(axis.candidates/2);
});
