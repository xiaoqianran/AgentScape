import * as THREE from 'three';
import {it,expect} from 'vitest';
import {prepareTemporalCullCamera} from '../../modules/rendering/TemporalCullCamera.js';
it('contains all subpixel-jittered frusta without touching the authored camera',()=>{
 const renderer={coordinateSystem:THREE.WebGPUCoordinateSystem,getDrawingBufferSize:t=>t.set(640,360)};
 const source=new THREE.PerspectiveCamera(55,1,.1,100);source.position.set(3,2,5);source.lookAt(0,0,0);source.updateMatrixWorld(true);
 const projection=source.projectionMatrix.clone(),guard=prepareTemporalCullCamera(renderer,source);
 const g=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(guard.projectionMatrix,guard.matrixWorldInverse),guard.coordinateSystem);
 for(const x of [-.5,.5])for(const y of [-.5,.5]){
  const camera=source.clone();camera.coordinateSystem=renderer.coordinateSystem;camera.setViewOffset(640,360,x,y,640,360);camera.updateMatrixWorld(true);
  for(const sx of [-.99999,.99999])for(const sy of [-.99999,.99999])for(const z of [.1,.9]){
    const point=new THREE.Vector3(sx,sy,z).unproject(camera);
    expect(g.containsPoint(point)).toBe(true);
  }
 }
 expect(source.projectionMatrix.equals(projection)).toBe(true);expect(source.view).toBeNull();
 expect(prepareTemporalCullCamera(renderer,source,guard)).toBe(guard);
 source.setViewOffset(640,360,0,0,320,360);expect(prepareTemporalCullCamera(renderer,source)).toBeNull();
});
