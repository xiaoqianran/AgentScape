import {Vector2} from 'three';

// TRAA samples a Halton offset within half a pixel. Cull against an
// expanded, unjittered frustum covering the entire subpixel sequence.
// Keep occlusion and reordered instance buffers out of this path:
// neither has a validated temporal motion-vector contract yet.
export function prepareTemporalCullCamera(renderer,source,target){
  if(!source?.isPerspectiveCamera||source.view?.enabled||source.reversedDepth||
    renderer?.reversedDepthBuffer||renderer?.logarithmicDepthBuffer||renderer?.xr?.isPresenting)return null;
  const size=renderer.getDrawingBufferSize?.(new Vector2());
  if(!Number.isFinite(size?.x)||!Number.isFinite(size?.y)||size.x<2||size.y<2)return null;
  source.updateWorldMatrix(true,false);
  const camera=target??source.clone(false);
  camera.copy(source,false);
  source.matrixWorld.decompose(camera.position,camera.quaternion,camera.scale);
  camera.parent=null;camera.matrixAutoUpdate=true;camera.matrixWorldAutoUpdate=true;
  camera.aspect=size.x/size.y;camera.view=null;
  camera.coordinateSystem=renderer.coordinateSystem??source.coordinateSystem;
  camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
  const p=camera.projectionMatrix.elements;
  const x=size.x/(size.x+2),y=size.y/(size.y+2);
  for(let i=0;i<16;i+=4){p[i]*=x;p[i+1]*=y;}
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  return camera;
}
