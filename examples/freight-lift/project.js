import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createFreightLift} from './lift.js';

export function createProject({THREE,container,resource,signal}) {
  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(39,1,.05,50);
  scene.background=new THREE.Color(0x211a27);
  scene.fog=new THREE.Fog(0x211a27,12,26);
  camera.position.set(7,5.8,-3.8);camera.lookAt(0,.83,1);
  const renderer=container?new THREE.WebGLRenderer({antialias:true}):{render(){},extensions:{has:()=>false},dispose(){}};
  let resize=null;
  if(container){
    renderer.toneMapping=THREE.ACESFilmicToneMapping;
    renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));
    container.append(renderer.domElement);
    resize=new ResizeObserver(()=>{
      const {clientWidth:w,clientHeight:h}=container;
      if(w&&h){camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h,false);}
    });
    resize.observe(container);
  }
  scene.add(new THREE.HemisphereLight(0xf5deff,0x70505a,2.25));
  for(const [color,power,position] of [[0xffe3c5,2.4,[3,8,1]],[0xd4a6ee,1,[-3,3,-4]]]){
    const light=new THREE.DirectionalLight(color,power);
    light.position.fromArray(position);scene.add(light);
  }
  const model=createFreightLift({THREE,scene,loadCargoVisual:async actionSignal=>{
    if(signal.aborted||actionSignal?.aborted)throw Error('FREIGHT_VISUAL_REPLACE_CANCELLED');
    return (await new GLTFLoader().loadAsync(resource('cheesebox.glb'))).scene;
  }});
  return {scene,camera,renderer,staticMeshes:model.staticMeshes,onFixedStep:model.update,
    async setup({scene:api,world}){
      model.install({scene:api,world});
      for(const [id,position] of [['porter',model.start],['assistant',model.rival]]){
        if(world.store.has(id))continue;
        const added=await api.addModel({id,asset:'builtin://agent',position});
        if(added.status!=='succeeded')throw Error('FREIGHT_ACTOR_LOAD_FAILED');
      }
    },
    serialize:model.serialize,restore:model.restore,
    dispose(){
      resize?.disconnect();model.dispose();
      const geometries=new Set(),materials=new Set();
      scene.traverse(node=>{
        if(node.geometry)geometries.add(node.geometry);
        for(const material of Array.isArray(node.material)?node.material:[node.material])if(material)materials.add(material);
      });
      for(const item of [...materials,...geometries])item.dispose();
      renderer.dispose();
    }
  };
}
