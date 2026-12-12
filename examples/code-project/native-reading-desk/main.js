// A plain Three.js entry. Open this directory in Studio or use it with a local ESM bundler.
import * as THREE from 'three';

const scene=new THREE.Scene();
scene.background=new THREE.Color(0x202b36);
const camera=new THREE.PerspectiveCamera(34,1,.03,40);
camera.position.set(2.1,2.2,3.1);
camera.lookAt(0,.66,0);
const renderer=new THREE.WebGLRenderer({antialias:true});
document.body.appendChild(renderer.domElement);
renderer.shadowMap.enabled=true;
renderer.shadowMap.type=THREE.PCFSoftShadowMap;

function resize(){
  const w=window.innerWidth,h=window.innerHeight;
  renderer.setSize(w,h);
  renderer.domElement.style.cssText='width:100%;height:100%;object-fit:contain';
  camera.aspect=w/h;
  camera.updateProjectionMatrix();
}
resize();
window.addEventListener('resize',resize);

const ambient=new THREE.HemisphereLight(0xfff1de,0x6478ab,1.3);
const sun=new THREE.DirectionalLight(0xffd2a2,2.3);
sun.position.set(-2,4,1.5);
sun.castShadow=true;
sun.shadow.mapSize.set(1024,1024);
scene.add(ambient,sun);

function item(name,geometry,color,x,y,z){
  const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color,roughness:.65}));
  mesh.name=name;
  mesh.position.set(x,y,z);
  mesh.receiveShadow=mesh.castShadow=true;
  scene.add(mesh);
  return mesh;
}
const box=(name,w,h,d,color,x,y,z)=>item(name,new THREE.BoxGeometry(w,h,d),color,x,y,z);
box('Floor',5,.04,4,0x30424d,0,-.02,0);
box('Oak desk',1.8,.08,.85,0xb0764f,0,.76,0);
for(const x of [-.78,.78])for(const z of [-.32,.32])
  box('Leg',.06,.72,.06,0x182633,x,.36,z);
box('Drawer',.75,.13,.65,0x915535,0,.65,.05);
box('Brass handle',.19,.02,.034,0xe6b363,0,.65,.39);

const book=box('Mesh_014',.41,.05,.29,0x19756f,-.23,.825,.03);
book.userData.semantic={category:'book',label:'植物图鉴'};
book.rotation.y=-.14;
const cup=item('Coffee mug',new THREE.CylinderGeometry(.09,.075,.18,48),0xfff0cd,.29,.89,.13);
item('Coffee',new THREE.CylinderGeometry(.078,.078,.004,48),0x45241c,.29,.981,.13);
item('Handle',new THREE.TorusGeometry(.046,.012,12,32),0xfff0cd,.38,.89,.13);
item('Lamp base',new THREE.CylinderGeometry(.12,.12,.025,48),0xd8a14f,-.65,.8125,-.18);
item('Stem',new THREE.CylinderGeometry(.013,.013,.44),0xd8a14f,-.65,1.04,-.18);
item('Lamp shade',new THREE.CylinderGeometry(.11,.19,.17,48,1,true),0xe79052,-.65,1.29,-.18);
const bulb=new THREE.PointLight(0xffb562,.7,1.1);
bulb.position.set(-.65,1.21,-.18);
scene.add(bulb);
renderer.setAnimationLoop(time=>{
  bulb.intensity=.7+.03*Math.sin(time*.002);
  renderer.render(scene,camera);
});
