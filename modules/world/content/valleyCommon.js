import * as THREE from 'three';
import {disposeObject3D} from '../../rendering/disposeObject3D.js';

// Original, reusable native environment. Water is visual; the actual walkable
// area is the two banks and the bridge, not one invisible floor across the river.
export function createValleyCommon() {
  const root=new THREE.Group(), navigationRoot=new THREE.Group(), colliders=[];
  root.name='ValleyCommon'; root.userData.environment='valley-common';
  navigationRoot.name='Valley navigation geometry'; root.add(navigationRoot);
  const materials=new Map();
  const mat=(color,extra={})=>{
    const key=JSON.stringify([color,extra]);
    if(!materials.has(key))materials.set(key,new THREE.MeshStandardMaterial({color,roughness:.9,...extra}));
    return materials.get(key);
  };
  const box=(name,size,pos,color,{solid=false,nav=false}={})=>{
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size),mat(color));
    mesh.name=name;mesh.position.set(...pos);mesh.castShadow=solid;mesh.receiveShadow=true;
    mesh.userData.navigationIgnore=!nav;root.add(mesh);
    if(solid){
      colliders.push({shape:'box',halfExtents:size.map(x=>x/2),translation:pos});
      if(size[1]>.15){const obstacle=new THREE.Mesh(new THREE.BoxGeometry(...size),proxyMat);obstacle.name=name+' nav';obstacle.position.set(...pos);obstacle.raycast=()=>{};navigationRoot.add(obstacle);}
    }
    return mesh;
  };
  const proxyMat=new THREE.MeshBasicMaterial({visible:false});
  const solid=(name,size,pos)=>{
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size),proxyMat);
    mesh.name=name;mesh.position.set(...pos);mesh.raycast=()=>{};navigationRoot.add(mesh);
    colliders.push({shape:'box',halfExtents:size.map(x=>x/2),translation:pos});
    return mesh;
  };
  // The top of each proxy is exactly y=0. Width of bridge 4.8 m gives
  // ample clearance for the current 0.3 m agent navigation radius.
  const floor=solid('South bank',[40,.30,13], [0,-.15,8.5]);
  solid('North bank',[40,.30,13], [0,-.15,-8.5]);
  solid('Bridge walkable deck',[4.8,.30,4], [0,-.15,0]);
  box('South meadow',[40,.12,13],[0,-.06,8.5],0x90ad87);
  box('North meadow',[40,.12,13],[0,-.06,-8.5],0x91aa80);
  box('River',[40,.08,4],[0,-.21,0],0x76b4bd);
  box('Bridge deck',[4.8,.10,4],[0,-.05,0],0xb99871);
  for(let z=-1.8;z<=1.8;z+=.4)box('Bridge board seam',[4.7,.016,.025],[0,.008,z],0x7b6048);
  for(const x of [-2.3,2.3]){
    box('Bridge handrail',[.12,.12,4],[x,.9,0],0x725c49,{solid:true});
    for(const z of [-1.8,0,1.8])box('Bridge rail post',[.12,.94,.12],[x,.47,z],0x725c49,{solid:true});
  }
  // Paths stay flush with the collision floor and do not change geometry ownership.
  box('North road',[30,.014,2.8],[0,.007,-5.0],0xd3c5a8);
  box('South road',[30,.014,2.8],[0,.007,5.0],0xd3c5a8);
  box('North bridge path',[3.1,.016,3.1],[0,.008,-3.55],0xd3c5a8);
  box('South bridge path',[3.1,.016,3.1],[0,.008,3.55],0xd3c5a8);

  // Three open-front structures. Walls are physically solid; the entire
  // front remains open for actors and imported furnishings.
  function shelter(name,x,z,w,d,wall,roof,front=1) {
    box(name+' floor',[w,.09,d],[x,.045,z],0xd1b99b,{solid:true});
    box(name+' back',[w,3,.18],[x,1.5,z-front*d/2],wall,{solid:true});
    for(const s of [-1,1]){
      box(name+' side',[.18,2.4,d],[x+s*w/2,1.2,z],wall,{solid:true});
      box(name+' post',[.19,3,.19],[x+s*(w/2-.1),1.5,z+front*(d/2-.1)],0x6c5544,{solid:true});
    }
    for(const side of [-1,1]){
      const canopy=box(name+' pitched roof',[w*.55,.18,d+.7],[x+side*w*.26,3.35,z],roof);
      canopy.rotation.z=-side*.30;
      box(name+' roof eave',[.14,.16,d+.7],[x+side*(w/2+.23),2.95,z],0x654c40);
      const window=box(name+' side window',[.035,1.15,1.25],[x+side*(w/2+.10),1.58,z-.3],0xa8d4cf);
      box(name+' window sill',[.15,.1,1.5],[x+side*(w/2+.14),.96,z-.3],0x795d49);
    }
    box(name+' roof ridge',[.18,.16,d+.72],[x,3.75,z],0x694e42);
    for(const dx of [-w*.25,0,w*.25])
      box(name+' rafter',[.12,.18,d+.4],[x+dx,2.98,z],0x725f4e);
    return {x,z};
  }
  shelter('Community hall',-9,-10,7,5.4,0xe7d6b7,0x956c5a);
  shelter('Workshop',9,-10,6,5.4,0xd7c8a7,0x708276);
  shelter('Home',-9,10,5.6,5.0,0xe8d1b8,0x9b6b60,-1);
  // Low benches and tables are static scenery, not advertised as sitable or
  // movable interactive assets. Actor objects can be added separately via SDK.
  box('Hall table',[3,.16,1.1],[-9,.78,-10],0x946e4f,{solid:true});
  for(const x of [-10.4,-7.6])box('Hall bench',[1.1,.14,.45],[x,.47,-8.6],0xae8a68,{solid:true});
  box('Workshop bench',[2.8,.16,1],[9,.85,-10.9],0xa7835d,{solid:true});
  for(const x of [7.8,10.2])for(const z of [-11.25,-10.55])box('Workshop bench leg',[.12,.77,.12],[x,.38,z],0x725c49);
  for(const x of [-10.2,-7.8])for(const z of [-10.35,-9.65])box('Hall table leg',[.12,.7,.12],[x,.35,z],0x725c49);
  for(const x of [-9.65,-8.35])for(const z of [9.25,9.95])box('Home table leg',[.12,.7,.12],[x,.35,z],0x725c49);
  box('Home table',[1.7,.16,1],[-9,.78,9.6],0xa37959,{solid:true});
  // A shared focal point; basin is visual-only, not a simulated water system.
  const basin=new THREE.Mesh(new THREE.CylinderGeometry(1.15,1.25,.32,32),mat(0xc3c6ad));
  basin.name='Common basin';basin.position.set(8,.16,8);basin.castShadow=true;basin.receiveShadow=true;root.add(basin);
  colliders.push({shape:'cylinder',radius:1.25,halfHeight:.16,translation:[8,.16,8]});
  const basinNav=new THREE.Mesh(new THREE.CylinderGeometry(1.25,1.25,.32,16),proxyMat);basinNav.name='Common basin nav';basinNav.position.set(8,.16,8);basinNav.raycast=()=>{};navigationRoot.add(basinNav);
  const water=new THREE.Mesh(new THREE.CircleGeometry(.96,32),mat(0x89c6ca,{metalness:.08,roughness:.25}));
  water.name='Basin water';water.rotation.x=-Math.PI/2;water.position.set(8,.33,8);root.add(water);

  // Flower beds, shore boulders and grasses are visual accents, not fixtures.
  for(const [x,z] of [[-13,-6],[13,-6],[-13,6],[11,6]]){
    box('Garden bed',[2.3,.18,.7],[x,.1,z],0x806b53);
    for(let n=0;n<9;n++){
      const stem=new THREE.Mesh(new THREE.CylinderGeometry(.025,.035,.32,5),mat(0x628c63));
      stem.position.set(x-1+n*.25,.34,z);root.add(stem);
      const blossom=new THREE.Mesh(new THREE.SphereGeometry(.11,6,4),mat(n%3===0?0xf8d1b6:n%3===1?0xe2aeac:0xf4e9b9));
      blossom.name='Garden blossom';blossom.position.set(x-1+n*.25,.53,z);root.add(blossom);
    }
  }
  for(let i=0;i<18;i++){
    const rock=new THREE.Mesh(new THREE.IcosahedronGeometry(.25+(i%3)*.08,0),mat(i%2?0xb1bbae:0x95a89a));
    rock.name='Stream bank stone';rock.position.set(-17+i*2,.04,(i%2?1:-1)*2.15);rock.scale.set(1.5,.6,1);root.add(rock);
  }
  // Soft stone edges and windbreaks keep the paths legible from above.
  for(const x of [-12,-6,6,12]){
    box('Lantern post',[.12,1.5,.12],[x,.75,5],0x695946);
    const lantern=box('Lantern glass',[.30,.35,.30],[x,1.68,5],0xf5dfac);
    lantern.material=mat(0xf5dfac,{emissive:0xe7bd7e,emissiveIntensity:.20});
    box('Lantern cap',[.38,.08,.38],[x,1.9,5],0x695946);
  }
  for(const [x,z] of [[-15,-4],[-4,-13],[4,-13],[15,4],[-4,13],[15,13]]){
    for(let j=0;j<3;j++){
      const shrub=new THREE.Mesh(new THREE.IcosahedronGeometry(.45+j*.12,1),mat([0x6e9271,0x88a77c,0x789a6e][j]));
      shrub.name='Valley shrub';shrub.position.set(x+j*.6,.35,z+(j%2)*.3);shrub.scale.y=.75;root.add(shrub);
    }
  }
  // Seeded placement keeps previews and saved scenes repeatable.
  let state=72491;
  const random=()=>{state=(1664525*state+1013904223)>>>0;return state/4294967296;};
  const trunkGeo=new THREE.CylinderGeometry(.17,.24,2.6,7),leafGeo=new THREE.IcosahedronGeometry(1,1),coniferGeo=new THREE.ConeGeometry(1,2,7);
  const trunkMat=mat(0x705d49),leafMats=[mat(0x648568),mat(0x789775),mat(0x8ba17b)];
  const trunk=new THREE.InstancedMesh(trunkGeo,trunkMat,42);
  const crowns=leafMats.map((m,i)=>new THREE.InstancedMesh(i===2?coniferGeo:leafGeo,m,14));
  trunk.name='Valley trees';trunk.userData.navigationIgnore=true;root.add(trunk,...crowns);
  const temp=new THREE.Object3D();
  for(let i=0;i<42;i++){
    // Forest forms a backdrop, keeping public paths and interiors clear.
    const side=i%2===0?-1:1;
    const x=side*(15+random()*5),z=-14+random()*28,scale=.8+random()*.65;
    temp.position.set(x,1.3*scale,z);temp.scale.setScalar(scale);temp.updateMatrix();trunk.setMatrixAt(i,temp.matrix);
    temp.position.y=(i%3===2?3.0:2.7)*scale;temp.scale.set(1.25*scale,(i%3===2?1.35:1.5)*scale,1.25*scale);temp.updateMatrix();crowns[i%3].setMatrixAt(Math.floor(i/3),temp.matrix);
    colliders.push({shape:'cylinder',radius:.25*scale,halfHeight:1.3*scale,translation:[x,1.3*scale,z]});
    const treeNav=new THREE.Mesh(new THREE.CylinderGeometry(.25*scale,.25*scale,2.6*scale,6),proxyMat);treeNav.name='Tree nav';treeNav.position.set(x,1.3*scale,z);treeNav.raycast=()=>{};navigationRoot.add(treeNav);
  }
  for(const mesh of [trunk,...crowns]){mesh.castShadow=true;mesh.receiveShadow=true;mesh.userData.navigationIgnore=true;mesh.instanceMatrix.needsUpdate=true;}
  // Distant layered peaks are decorative and deliberately outside nav.
  for(const [x,z,r,h,c] of [[-22,-26,13,17,0x718e86],[-7,-31,16,22,0x839a8a],[10,-29,13,18,0x94a99a],[25,-27,15,19,0x708b87]]){
    const peak=new THREE.Mesh(new THREE.ConeGeometry(r,h,5),mat(c));
    peak.name='Distant mountain';peak.position.set(x,h/2-1,z);peak.rotation.y=.3;peak.userData.navigationIgnore=true;root.add(peak);
  }
  root.add(new THREE.HemisphereLight(0xf7f0df,0x718e80,2.1));
  const sun=new THREE.DirectionalLight(0xffeacb,2.4);sun.position.set(-16,30,20);sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-25,right:25,top:25,bottom:-25,near:1,far:90});sun.shadow.mapSize.set(1024,1024);sun.shadow.normalBias=.025;root.add(sun);
  root.traverse(o=>{if(o.isMesh && o.parent!==navigationRoot)o.userData.navigationIgnore=true;});
  root.updateMatrixWorld(true);
  let disposed=false;
  return {id:'valley-common',root,floor,navigationRoot,colliders,
    layout:{bounds:{min:[-19,-14.5],max:[19,14.5]},groundY:0,margin:.2},
    navigation:{agentRadius:.3,agentHeight:1.7,maxClimb:.3},
    camera:{position:[25,20,34],target:[0,1,0]},
    humanSpawn:{position:[0,0,10],target:[0,1,0]},
    rendering:{background:0xc5e2e5,fog:{color:0xc9dfdd,near:42,far:100},exposure:1},
    views:[
      {label:'山谷全景',position:[25,20,34],target:[0,1,0]},
      {label:'溪流与桥',position:[8,4,10],target:[0,1,0]},
      {label:'公共会客厅',position:[-9,3,-3],target:[-9,1.5,-10]},
      {label:'工坊',position:[9,3,-3],target:[9,1.5,-10]},
      {label:'居所',position:[-9,3,3],target:[-9,1.5,10]}
    ],
    dispose(){if(disposed)return;disposed=true;sun.shadow.dispose();for(const o of [trunk,...crowns])o.dispose();disposeObject3D(root);}
  };
}
