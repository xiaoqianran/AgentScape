import * as THREE from 'three';

// Authored, immutable room definitions. All three instances share one world,
// collision space, navigation mesh and clock.
export const districtLocations = Object.freeze([
  {id:'home', label:'住宅', x:-7, tint:0xd8c3b0, entrance:[-7,0,2]},
  {id:'cafe', label:'咖啡店', x:0, tint:0xb6c8ae, entrance:[0,0,2]},
  {id:'shop', label:'商店', x:7, tint:0xe0d3a2, entrance:[7,0,2]}
]);

export function createLifeDistrict() {
  const root = new THREE.Group(), colliders=[];
  root.name='LifeDistrict';
  root.userData.environment='life-district';
  const box=(name,size,position,color,solid=false)=>{
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshStandardMaterial({color,roughness:.85}));
    mesh.name=name; mesh.position.set(...position); mesh.receiveShadow=true; mesh.castShadow=solid;
    mesh.userData.navigationIgnore=!solid;
    root.add(mesh);
    if(solid)colliders.push({shape:'box',halfExtents:size.map(n=>n/2),translation:position});
    return mesh;
  };
  const floor=box('Ground',[24,.24,15],[0,-.12,0],0x96a890,true);
  box('Street',[24,.02,3],[0,.005,4],0xcfc4b1);
  for(const room of districtLocations) {
    const {id,x,tint}=room;
    box(id+' floor',[6,.02,5],[x,.005,-.6],tint);
    box(id+' back',[6,1.7,.18],[x,.85,-3.1],tint,true);
    for(const side of [-1,1]){
      box(id+' wall',[.18,1.25,5],[x+3*side,.625,-.6],tint,true);
      box(id+' jamb',[1.65,.85,.18],[x+2.175*side,.425,1.9],tint,true);
    }
  }
  root.add(new THREE.HemisphereLight(0xfff8e7,0x657479,2));
  const sun=new THREE.DirectionalLight(0xffffff,2.4);sun.position.set(-8,12,12);root.add(sun);
  return {id:'life-district',root,floor,colliders,layout:{bounds:{min:[-11,-7],max:[11,7]},groundY:0,margin:1},
    camera:{position:[1,19,23],target:[0,0,0]},rendering:{background:0xe8eee6,exposure:1},dispose(){}};
}
