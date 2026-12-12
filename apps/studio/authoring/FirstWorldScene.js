import * as T from 'three';
import {setAuthoringObjectId} from '../../../application/world-authoring/AuthoringIdentity.js';

function mesh(parent,name,geometry,color,x,y,z){
  const node=new T.Mesh(geometry,new T.MeshStandardMaterial({color,roughness:.75,flatShading:true}));
  node.name=name;
  node.position.set(x,y,z);
  parent.add(node);
  return node;
}

export function createLessonIsland(scene){
  scene.background=new T.Color('#201d37');
  const island=new T.Group();
  island.name='星光浮岛';
  setAuthoringObjectId(island,'academy-island');
  scene.add(island);
  const light=new T.HemisphereLight(0xfff9ff,0xc5a7ff,1.65);
  light.name='天光';
  const sun=new T.DirectionalLight(0xffedcc,2.25);
  sun.position.set(4,9,6);
  sun.name='日光';
  scene.add(light,sun);
  mesh(island,'岩层',new T.CylinderGeometry(4.6,2.7,1.5,12),'#68589b',0,-1,0);
  mesh(island,'草地',new T.CylinderGeometry(4.5,4.65,.35,12),'#78c6ad',0,-.175,0);
  mesh(island,'观星台',new T.CylinderGeometry(1.45,1.6,.28,12),'#d9d5ff',0,.14,0);
  for(const [x,z,s] of [[-3,-1,1.2],[-2.1,-2.5,1.55],[1,-3.2,1],[3,-1,1.3],[-2.7,1.7,.7]]){
    const tree=new T.Group();
    tree.name='松树';
    tree.position.set(x,0,z);
    tree.scale.setScalar(s);
    island.add(tree);
    mesh(tree,'树干',new T.CylinderGeometry(.12,.15,.8,6),'#935c53',0,.4,0);
    mesh(tree,'下层枝叶',new T.ConeGeometry(.75,1.6,7),'#347f87',0,1.25,0);
    mesh(tree,'树梢',new T.ConeGeometry(.55,1.35,7),'#54b39c',0,1.9,0);
  }
  for(let i=0;i<4;i++){
    mesh(island,'踏石',new T.CylinderGeometry(.42,.44,.08,7),'#e2d4bd',i%2*.28,.04,2+i*.65).scale.z=.66;
  }
}

export function addCrystal(authoring,world){
  const gem=new T.Group();
  setAuthoringObjectId(gem,'academy-crystal');
  gem.name='星光水晶';
  gem.position.set(0,1.36,0);
  mesh(gem,'晶尖',new T.ConeGeometry(.82,.85,6),'#ffba68',0,.425,0);
  mesh(gem,'晶底',new T.ConeGeometry(.82,1,6),'#ef795a',0,-.5,0).rotation.z=Math.PI;
  authoring.scene.add(gem);
  try { authoring.commit('放置星光水晶'); }
  catch(error){gem.removeFromParent();throw error;}
  world.events.emit('authoring.changed',{});
}

export function frameLessonView(world,[x,y,z]){
  const view=world.rendering.viewport();
  if(!view)return;
  const rect=view.element.getBoundingClientRect();
  const fit=Math.max(1,rect.height/Math.max(1,rect.width)*.98);
  view.camera.position.set(x,y,z).multiplyScalar(fit);
  view.controls.target.set(0,.65,0);
  view.controls.update();
}

export function observeLessonOrbit(world,moved){
  const orbit=world.rendering.viewport()?.controls;
  if(!orbit)return;
  const start=()=>orbit.addEventListener('change',moved);
  const end=()=>orbit.removeEventListener('change',moved);
  orbit.addEventListener('start',start);
  orbit.addEventListener('end',end);
  const off=world.events.on('editor.preset',moved);
  return ()=>{end();orbit.removeEventListener('start',start);orbit.removeEventListener('end',end);off?.();};
}
