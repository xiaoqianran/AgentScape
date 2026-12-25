import * as THREE from 'three';
import { AgentScape, createSeatPosture } from 'agentscape3d-engine';

export const rooms = {
  kitchen: [-3, -2], living: [-3, 2.8], study: [3, -2], bedroom: [3, 2.8],
};
const box = (scene, size, xyz, color) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial({color}));
  mesh.position.set(...xyz); scene.add(mesh); return mesh;
};

export async function openHome({renderer, cupRoom = 'living', baseURL = './', saved = null, layout = {}} = {}) {
  if (!['kitchen', 'living', 'missing'].includes(cupRoom)) throw Error('Unknown layout');
  const customLayout=Object.keys(layout).length>0;
  if(saved&&customLayout)throw Error('Saved overlays require their original Home layout');
  const host = new THREE.Scene(), camera = new THREE.PerspectiveCamera(42, 1, .05, 80);
  host.background = new THREE.Color(0xe5e4dd); camera.position.set(8, 12, 14); camera.lookAt(0, 0, 0);
  host.add(new THREE.HemisphereLight(0xffffff, 0xa49a8b, 2.5));
  const sun = new THREE.DirectionalLight(0xffffff, 2); sun.position.set(3, 9, 4); host.add(sun);
  const floor = box(host, [14,.2,12], [0,-.1,0], 0xc4baaa);
  for (const [i, [x,z]] of Object.values(rooms).entries())
    box(host, [5.8,.008,4.4], [x, .003,z], [0xb7cbb9,0xe3c6a9,0xbccdd2,0xcabbd0][i]);
  box(host,[1.5,.45,2.2],[3,.225,2.8],0xb39cb9);
  const desk = layout.without==='desk'?null:box(host,[1.1,.8,1.1],layout.desk ?? [3,.4,-2],0x607e79);
  const chair = layout.without==='seat'?null:box(host,[.95,.29,.30],layout.seat ?? [-4,.145,2.65],0x885f4b);
  const bulb = new THREE.PointLight(0xffdf94, 9); bulb.position.fromArray(layout.light ?? [-2,1.6,-1.8]); host.add(bulb);
  const shade = box(host,[.28,.30,.28],bulb.position.toArray(),0xffdf94);
  let posture;
  const session = await AgentScape.attach({scene:host, camera, renderer, autoStart:false, walkableMesh:floor,
    assetBaseUrl:new URL(baseURL,location.href).href,
    hostProjectId:customLayout?undefined:'interactive-home',hostRevision:'layout-1-'+cupRoom,
    onFixedStep:(dt,tick)=>posture?.update(dt,tick)});
  const releaseHost=()=>host.traverse(o=>{o.geometry?.dispose();o.material?.dispose?.();});
  const api = session.scene, bind = data => api.native.bindComponent(data);
  try {
    if(desk) bind({id:'study-desk',object:desk,semantic:{label:'Study desk'},physics:{body:'fixed',colliders:'mesh-bounds'},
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
    // Resolve the authored stance only inside the selected seat capability. Never teleport
    // the actor, expose slot coordinates to the policy, or seat it after a cancelled walk.
    function canSit({actor}) {
      if(actor!=='helper'||posture?.read().posture!=='standing')return false;
      const p=session.world.physics.getPosition(actor);
      return Boolean(p&&chair&&Math.hypot(p[0]-chair.position.x,p[2]-chair.position.z)<=2.15);
    }
    async function sitAtSeat(_args,{actor,signal}) {
      const movement=session.world.locomotion, owner={}, release=movement.reserveMovement(actor,owner);
      if(!release) throw Error('SEAT_APPROACH_BUSY');
      const cancel=()=>movement.cancelOwned(actor,owner,'SEAT_APPROACH_CANCELLED');
      try{
        signal?.throwIfAborted();signal?.addEventListener('abort',cancel,{once:true});
        const result=await movement.navigate(actor,posture.approachPosition(),{owner,stop:.10,timeout:8});
        signal?.throwIfAborted();
        if(result.status!=='arrived'||!result.targetReached) throw Error('SEAT_APPROACH_UNREACHABLE');
      }finally{signal?.removeEventListener('abort',cancel);release();}
      return posture.sit({signal});
    }
    if(chair) bind({id:'living-seat',object:chair,physics:{body:'fixed',colliders:'mesh-bounds'},
      semantic:{label:'Living room seat',read:()=>posture?.read()??{}},
      actions:[{name:'sit',available:canSit,
        execute:sitAtSeat,
        verify:()=>({verified:posture.read().evidence?.supported===true,kind:'kinematic-supported-posture',physicsVerified:false})}]});
    if(saved) await api.restoreOverlay(saved.storage,saved.root);
    else for (const [id,asset,position] of [['cupboard','cabinet',layout.cabinet ?? [-5,0,-2]],['helper','agent',layout.spawn ?? [-3,0,0.8]]]) {
      if(id==='cupboard' && layout.without==='cabinet') continue;
      const result=await api.addModel({id,asset:'builtin://'+asset,position,level:'physical'});
      if(result.status!=='succeeded') throw Error(JSON.stringify(result.diagnostics));
    }
    if(chair) posture=createSeatPosture(session,{actorId:'helper',seatId:'living-seat',
      slot:{localPosition:[0,.145,0],floorOffset:.29,width:.95,depth:.30}});
    for(let i=0;i<60;i++)api.step();
    const close=()=>{posture?.dispose();lamp.dispose();session.close();releaseHost();};
    return {api,host,camera,posture,lamp,bulb,close,cupRoom,world:session.world};
  } catch(error) {posture?.dispose();session.close();releaseHost();throw error;}
}
