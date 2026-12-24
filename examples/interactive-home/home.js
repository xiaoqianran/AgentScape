import * as THREE from 'three';
import { AgentScape, createSeatPosture } from 'agentscape3d-engine';

export const rooms = {
  kitchen: [-3, -2], living: [-3, 2.8], study: [3, -2], bedroom: [3, 2.8],
};
const box = (scene, size, xyz, color) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial({color}));
  mesh.position.set(...xyz); scene.add(mesh); return mesh;
};

export async function openHome({renderer, cupRoom = 'living', baseURL = './', saved = null} = {}) {
  if (!['kitchen', 'living', 'missing'].includes(cupRoom)) throw Error('Unknown layout');
  const host = new THREE.Scene(), camera = new THREE.PerspectiveCamera(42, 1, .05, 80);
  host.background = new THREE.Color(0xe5e4dd); camera.position.set(8, 12, 14); camera.lookAt(0, 0, 0);
  host.add(new THREE.HemisphereLight(0xffffff, 0xa49a8b, 2.5));
  const sun = new THREE.DirectionalLight(0xffffff, 2); sun.position.set(3, 9, 4); host.add(sun);
  const floor = box(host, [14,.2,12], [0,-.1,0], 0xc4baaa);
  for (const [i, [x,z]] of Object.values(rooms).entries())
    box(host, [5.8,.008,4.4], [x, .003,z], [0xb7cbb9,0xe3c6a9,0xbccdd2,0xcabbd0][i]);
  box(host,[1.5,.45,2.2],[3,.225,2.8],0xb39cb9);
  const desk = box(host,[1.1,.8,1.1],[3,.4,-2],0x607e79);
  const chair = box(host,[.95,.29,.30],[-4,.145,2.65],0x885f4b);
  const bulb = new THREE.PointLight(0xffdf94, 9); bulb.position.set(-2,1.6,-1.8); host.add(bulb);
  const shade = box(host,[.28,.30,.28],bulb.position.toArray(),0xffdf94);
  let posture;
  const session = await AgentScape.attach({scene:host, camera, renderer, autoStart:false, walkableMesh:floor,
    assetBaseUrl:new URL(baseURL,location.href).href,
    hostProjectId:'interactive-home',hostRevision:'layout-1-'+cupRoom,
    onFixedStep:(dt,tick)=>posture?.update(dt,tick)});
  const releaseHost=()=>host.traverse(o=>{o.geometry?.dispose();o.material?.dispose?.();});
  const api = session.scene, bind = data => api.native.bindComponent(data);
  try {
    bind({id:'study-desk',object:desk,physics:{body:'fixed',colliders:'mesh-bounds'},
      surfaces:[{id:'top',localPosition:[0,.4,0],size:[1.1,1.1]}]});
    if (cupRoom !== 'missing') {
      const [x,z] = rooms[cupRoom];
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(.13,.105,.28,20),new THREE.MeshStandardMaterial({color:0x286db7}));
      cup.name='Blue cup'; cup.position.set(x,.14,z); host.add(cup);
      bind({id:'blue-cup',object:cup,semantic:{label:'Blue cup'},physics:{body:'dynamic',mass:.3,carryable:true,colliders:'mesh-bounds'}});
    }
    const lightOn=saved?.host.lightOn??true;
    const setLight=powered=>{bulb.visible=powered;shade.material.color.setHex(powered?0xffdf94:0x756f63);};
    setLight(lightOn);
    const lamp = api.registerStateMachine({id:'kitchen-lamp',object:shade,initialState:{powered:lightOn},
      transitions:[{name:'turnOff',when:[{field:'powered',op:'eq',value:true}],effects:[{field:'powered',op:'set',value:false}]}],
      onChange:({powered})=>setLight(powered),
      verifyVisual:({powered})=>bulb.visible===powered});
    bind({id:'living-seat',object:chair,physics:{body:'fixed',colliders:'mesh-bounds'},
      semantic:{label:'Living room seat',read:()=>posture?.read()??{}},
      actions:[{name:'sit',available:({actor})=>actor==='helper'&&posture?.read().posture==='standing',
        execute:(_args,{signal})=>posture.sit({signal}),
        verify:()=>({verified:posture.read().evidence?.supported===true,kind:'kinematic-supported-posture',physicsVerified:false})}]});
    if(saved) await api.restoreOverlay(saved.storage,saved.root);
    else for (const [id,asset,position] of [['cupboard','cabinet',[-5,0,-2]],['helper','agent',[-3,0,0.8]]]) {
      const result=await api.addModel({id,asset:'builtin://'+asset,position,level:'physical'});
      if(result.status!=='succeeded') throw Error(JSON.stringify(result.diagnostics));
    }
    posture=createSeatPosture(session,{actorId:'helper',seatId:'living-seat',
      slot:{localPosition:[0,.145,0],floorOffset:.29,width:.95,depth:.30}});
    for(let i=0;i<60;i++)api.step();
    const close=()=>{posture.dispose();lamp.dispose();session.close();releaseHost();};
    return {api,host,camera,posture,lamp,bulb,close,cupRoom};
  } catch(error) {posture?.dispose();session.close();releaseHost();throw error;}
}
