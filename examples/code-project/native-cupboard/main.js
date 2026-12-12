import {assembly,register,check} from './assembly.js';

export async function createProject({THREE,container,rendering,resource,state,signal}){
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(45,1,.02,50);
  camera.position.set(.35,2.35,3.65);
  scene.background=new THREE.Color(0x263443);
  let url;
  try{url=resource('cupboard.glb');}catch{check(false,'CUPBOARD_RESOURCE_MISSING');}
  const bytes=new Uint8Array(await (await fetch(url,{signal})).arrayBuffer());
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
    n=>n.toString(16).padStart(2,'0')).join('');
  check(digest==='3b8c8db407e4b4e0d76b221696f1eb68792b7a956ebbb0c6a2e5c66cb8eb2a31','CUPBOARD_RESOURCE_CHANGED');
  if(state){
    check(state.node===assembly.node&&state.scaleX===assembly.scaleX&&state.offsetX===assembly.offsetX,
      'CUPBOARD_TARGET_CHANGED');
    check(state.taskVersion===1&&state.partName===assembly.partName&&state.mass===assembly.mass,
      'CUPBOARD_ACTION_CHANGED');
  }
  const renderer=new THREE.WebGLRenderer({antialias:true});
  let floor;
  function dispose(){floor?.geometry.dispose();floor?.material.dispose();renderer.dispose();}
  try{
    const model=await rendering.loadEmbeddedGlb(bytes,renderer);
    const door=model.getObjectByName(assembly.node);
    check(door,'CUPBOARD_TARGET_CHANGED');
    floor=new THREE.Mesh(new THREE.BoxGeometry(8,.2,8),new THREE.MeshStandardMaterial({color:0x778492}));
    floor.position.y=-.1;
    const key=new THREE.DirectionalLight(0xfff2dc,2.5);
    key.position.set(2,4,4);
    scene.add(model,floor,key,new THREE.HemisphereLight(0xffffff,0xbbccff,1.8));
    container.appendChild(renderer.domElement);
    rendering.fitViewport(container,renderer,camera);
    const controls=await rendering.orbit(camera,renderer.domElement);
    controls.target.set(0,.88,0);controls.update();
    let trial;
    return {scene,camera,renderer,walkableMesh:floor,dispose,
      async setup({scene:api}){
        trial=await register(api,door);
        if(!api.actors().agents.some(a=>a.id==='worker'))
          await api.addModel({id:'worker',asset:'builtin://agent',position:[-.85,0,.95]});
      },
      serialize:()=>({taskVersion:1,...assembly,digest,trial})};
  }catch(error){dispose();throw error;}
}
