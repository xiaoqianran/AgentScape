import * as THREE from 'three';

// Keep pointer events and transform commits in Studio. The frame supplies only camera data.
export function createPageGizmoOverlay(readViewport,id){
  const initial=readViewport(id);
  if(!initial?.container)return null;
  const renderer=new THREE.WebGLRenderer({alpha:true,antialias:true});
  const element=renderer.domElement;
  element.setAttribute('aria-label','网页三轴编辑层');
  element.style.cssText='position:absolute;z-index:1;touch-action:none';
  initial.container.appendChild(element);
  const camera=initial.orthographic?new THREE.OrthographicCamera():new THREE.PerspectiveCamera();
  const scene=new THREE.Scene();
  let handle;
  function draw(){
    handle=requestAnimationFrame(draw);
    const view=readViewport(id);
    element.hidden=!view||view.orthographic!==initial.orthographic;
    if(element.hidden)return;
    const [x,y,w,h]=view.rect;
    if(w<1||h<1||w>8192||h>8192){element.hidden=true;return;}
    const width=Math.round(w),height=Math.round(h);
    // Cap the backing buffer independently of the CSS viewport.
    const scale=Math.min(1,2048/Math.max(width,height));
    const bw=Math.max(1,Math.round(width*scale)),bh=Math.max(1,Math.round(height*scale));
    if(element.width!==bw||element.height!==bh)renderer.setSize(bw,bh,false);
    Object.assign(element.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px',
      clipPath:'inset('+[Math.max(0,-y),Math.max(0,x+w-view.container.clientWidth),
        Math.max(0,y+h-view.container.clientHeight),Math.max(0,-x)].map(n=>n+'px').join(' ')+')'});
    camera.matrix.fromArray(view.matrix).decompose(camera.position,camera.quaternion,camera.scale);
    camera.projectionMatrix.fromArray(view.projection);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    if(view.orthographic){
      camera.top=1/view.projection[5];camera.bottom=-camera.top;
    }else camera.fov=THREE.MathUtils.radToDeg(2*Math.atan(1/view.projection[5]));
    renderer.render(scene,camera);
  }
  draw();
  return {scene,camera,element,dispose(){
    cancelAnimationFrame(handle);
    element.remove();
    renderer.dispose();
    renderer.forceContextLoss();
  }};
}
