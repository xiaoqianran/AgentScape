import {assertEmbeddedGLB} from '../../../foundation/EmbeddedGLB.js';
import {parseCodeProject} from '../../../application/native-scene/CodeProject.js';

// A fixed, editable entry. Never interpolate file names or asset metadata into executable text.
const source=`export async function createProject({THREE,container,resource,rendering,signal}){
  const scene=new THREE.Scene();
  scene.background=new THREE.Color(0x24303c);
  const renderer=new THREE.WebGLRenderer({antialias:true});
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  let resize;
  try{
    const bytes=new Uint8Array(await (await fetch(resource('scene.glb'),{signal})).arrayBuffer());
    const model=await rendering.loadEmbeddedGlb(bytes,renderer);
    scene.add(model);
    const bounds=new THREE.Box3().setFromObject(model);
    const center=bounds.getCenter(new THREE.Vector3());
    const radius=bounds.getSize(new THREE.Vector3()).length()/2;
    if(!Number.isFinite(radius)||radius<=0)throw new Error('GLB_SCENE_BOUNDS_INVALID');
    const camera=new THREE.PerspectiveCamera(46,1,radius/1000,radius*100);
    camera.position.copy(center).addScaledVector(new THREE.Vector3(.16,.16,1).normalize(),radius*2.7);
    camera.lookAt(center);
    scene.add(new THREE.HemisphereLight(0xfff7ec,0xa6b7cb,2));
    const key=new THREE.DirectionalLight(0xffead3,2);
    key.position.set(3,6,5);
    scene.add(key);
    renderer.domElement.style.cssText='width:100%;height:100%;display:block';
    container.appendChild(renderer.domElement);
    const controls=await rendering.orbit(camera,renderer.domElement);
    controls.target.copy(center);
    controls.update();
    resize=new ResizeObserver(()=>{
      const w=Math.max(1,container.clientWidth),h=Math.max(1,container.clientHeight);
      renderer.setDrawingBufferSize(w,h,Math.min(2,window.devicePixelRatio||1,4096/Math.max(w,h)));
      camera.aspect=w/h;
      camera.updateProjectionMatrix();
    });
    resize.observe(container);
    return {scene,camera,renderer,dispose(){resize.disconnect();renderer.dispose();}};
  }catch(error){resize?.disconnect();renderer.dispose();throw error;}
}`;

export function createGlbProject(resource,name){
  assertEmbeddedGLB(Uint8Array.from(atob(resource.base64),c=>c.charCodeAt(0)));
  return parseCodeProject({schema:'agentscape.code-project',schemaVersion:1,
    id:'world_'+crypto.randomUUID().replaceAll('-',''),name:name||'GLB',source,resources:{'scene.glb':resource}});
}
