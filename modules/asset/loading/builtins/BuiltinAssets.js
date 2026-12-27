import { createHouseDoor } from './HouseDoor.js';
import { createIndustrialCabinet } from './IndustrialCabinet.js';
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

export const builtinAssetFactories = Object.freeze({
  agent: createAgent,
  chair: createChair,
  cup: createCup,
  table: createTable,
  desk_lamp: createDeskLamp,
  grand_piano:()=>createGrandPianoGeometry(THREE).object,
  house_door: createHouseDoor,
  industrial_cabinet: createIndustrialCabinet
});
