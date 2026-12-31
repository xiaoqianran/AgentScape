import { createHouseDoor } from './HouseDoor.js';
import { createIndustrialCabinet } from './IndustrialCabinet.js';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import * as THREE from 'three';
import {createGrandPianoGeometry} from '../../../rendering/geometry/GrandPiano.js';

const createAgent = async () => {
  const group = new THREE.Group();
  // Headless geometry is a non-rendered spatial proxy, not a character skin.
  const bounds = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.32, 1.06, 8, 16),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  bounds.name = 'AgentSpatialProxy';
  bounds.position.y = 0.85;
  group.add(bounds);

  const hold = new THREE.Group();
  hold.name = 'HoldAnchor';
  hold.position.set(0, 0.95, -0.62);
  group.add(hold);
  return group;
};

const createChair = async () => {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ color:0x71806a, roughness:0.75 });
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.1, 0.76), material);
  seat.position.y = 0.72;
  seat.castShadow = seat.receiveShadow = true;
  group.add(seat);

  const back = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.9, 0.1), material);
  back.position.set(0, 1.16, -0.33);
  back.castShadow = back.receiveShadow = true;
  group.add(back);

  for (const x of [-0.3, 0.3]) for (const z of [-0.3, 0.3]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.68, 0.08), material);
    leg.position.set(x, 0.34, z);
    leg.castShadow = leg.receiveShadow = true;
    group.add(leg);
  }
  return group;
};

const createCup = async () => {
  const group = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.13, 0.32, 28),
    new THREE.MeshStandardMaterial({ color:0xe9edf5, roughness:0.35 })
  );
  body.position.y = 0.16;
  body.castShadow = body.receiveShadow = true;
  group.add(body);
  return group;
};

const createTable = async () => {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ color:0x9a6a43, roughness:0.72 });
  const top = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.16, 1.25), material);
  top.position.y = 1;
  top.castShadow = top.receiveShadow = true;
  group.add(top);

  for (const x of [-1.02, 1.02]) for (const z of [-0.46, 0.46]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.94, 0.14), material);
    leg.position.set(x, 0.47, z);
    leg.castShadow = leg.receiveShadow = true;
    group.add(leg);
  }
  return group;
};

const createDeskLamp = async () => {
  const group = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({color:0x526f5c,roughness:.6});
  const shade = new THREE.MeshStandardMaterial({color:0xffdc9b,roughness:.65});
  const part=(geometry,material,y)=>{
    const mesh=new THREE.Mesh(geometry,material);mesh.position.y=y;group.add(mesh);return mesh;
  };
  part(new THREE.CylinderGeometry(.17,.19,.06,24),metal,.03);
  part(new THREE.CylinderGeometry(.022,.022,.4,12),metal,.26);
  part(new THREE.ConeGeometry(.18,.25,24,1,true),shade,.465).name='DeskLampShade';
  return group;
};

function textile(bag){
  const group=new THREE.Group();
  const part=(color,w,h,d,x,y,z,r=.012)=>{
    const mesh=new THREE.Mesh(new RoundedBoxGeometry(w,h,d,3,r),new THREE.MeshStandardMaterial({color,roughness:.88}));
    mesh.position.set(x,y,z);mesh.castShadow=mesh.receiveShadow=true;group.add(mesh);
  };
  if(bag){
    part(0x975638,.4,.24,.15,0,.12,0,.03);
    part(0x51342b,.16,.025,.03,0,.277,0);
    part(0xcd8752,.388,.13,.035,0,.175,.066);
    for(const x of [-.07,.07]){
      part(0x51342b,.02,.055,.03,x,.25,0);
      part(0xf4cc7c,.032,.041,.014,x,.12,.085);
    }
  }else{
    part(0x37847d,.44,.11,.4,0,.055,0,.05);
    part(0xb0ded0,.444,.009,.404,0,.055,0);
    for(const x of [-.09,.09])for(const z of [-.08,.08])part(0x215d59,.025,.005,.025,x,.11,z);
  }
  return group;
}

export const builtinAssetFactories = Object.freeze({
  agent: createAgent,
  chair: createChair,
  cup: createCup,
  table: createTable,
  life_cushion:()=>textile(false),life_satchel:()=>textile(true),
  desk_lamp: createDeskLamp,
  grand_piano:()=>createGrandPianoGeometry(THREE).object,
  house_door: createHouseDoor,
  industrial_cabinet: createIndustrialCabinet
});
