import * as THREE from 'three';

// Content only: each world has an independent environment provider and actor.
// Both deliberately call their own authored screen "desk_screen".
export const layouts={
  station:{id:'research-station-desk',title:'Research station · dispatch',actor:'researcher',palette:[0x627e89,0x283c49,0xb77948],screen:[.7,1.68,-1.65],size:[2.8,1.575],camera:[.2,2.25,5.1],actorPosition:[-3,0,.4]},
  library:{id:'library-archive-desk',title:'Library · archive',actor:'archivist',palette:[0xa89c82,0x48564b,0x8e5a3c],screen:[-.65,1.72,-1.9],size:[3.1,1.74375],camera:[-.2,2.15,5.3],actorPosition:[3,0,.35]}
};
export function createRoom(w){
  const root=new THREE.Group(),colliders=[],[base,wall,accent]=w.palette;
  const box=(name,size,position,color)=>{
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshStandardMaterial({color,roughness:.9}));
    mesh.name=name;mesh.position.fromArray(position);root.add(mesh);
    colliders.push({shape:'box',halfExtents:size.map(n=>n/2),translation:position});return mesh;
  };
  const floor=box('Floor',[12,.2,12],[0,-.1,0],base);
  box('Back wall',[9,3.6,.2],[0,1.8,-2.4],wall);
  const [x,y,z]=w.screen,[width,height]=w.size;
  box('Console frame',[width+.12,height+.12,.12],[x,y,z-.09],accent);
  box('Console desk',[width+.35,.18,.85],[x,.8,z+.1],wall);
  box('Desk support',[.25,.73,.6],[x,.37,z+.1],accent);
  if(w===layouts.station){
    box('Instrument bench',[1.5,.75,.6],[-3.2,.38,-1.7],accent);
    box('Instrument panel',[.95,1.15,.24],[-3.2,1.35,-1.92],wall);
  }else{
    for(const level of [.35,1.05,1.75,2.45])
      box('Archive shelf',[1.8,.12,.6],[3.1,level,-1.85],accent);
    box('Archive side',[.18,2.6,.64],[4.05,1.3,-1.85],wall);
  }
  const screen=new THREE.Mesh(new THREE.PlaneGeometry(width,height),new THREE.MeshBasicMaterial({color:0x1d272c}));
  screen.name='desk_screen';screen.position.fromArray(w.screen);screen.userData.navigationIgnore=true;root.add(screen);
  root.add(new THREE.HemisphereLight(0xfff7e2,0x5b6a70,2.6));
  const light=new THREE.DirectionalLight(0xffffff,2);light.position.set(2,6,5);root.add(light);
  return {id:w.id,root,floor,colliders,displaySurfaces:Object.freeze({desk_screen:screen}),
    layout:{bounds:{min:[-5,-5],max:[5,5]},groundY:0,margin:.5},
    camera:{position:w.camera,target:[x,y,z]},rendering:{background:0xc8d2cc},
    dispose(){root.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});}};
}
