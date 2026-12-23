import * as THREE from 'three';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
import {createPosture} from '../../modules/world/runtime/animation/SeatPosture.js';
import {seatDesigns,visitors,seatSlot,seatColliders} from './seats.js';
const el=id=>document.getElementById(id);
const scene=new THREE.Scene();scene.background=new THREE.Color(0x171727);
const camera=new THREE.PerspectiveCamera(42,1,.05,50);
camera.position.set(7,5,-7);camera.lookAt(0,.6,0);
const renderer=new THREE.WebGLRenderer({antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
renderer.toneMapping=THREE.ACESFilmicToneMapping;el('stage').append(renderer.domElement);
const resize=new ResizeObserver(()=>{const {clientWidth:w,clientHeight:h}=el('stage');if(w&&h){renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();}});
resize.observe(el('stage'));
const mesh=(parent,size,position,color)=>{
  const m=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshStandardMaterial({color,roughness:.7}));
  m.position.fromArray(position);parent.add(m);return m;
};
scene.add(new THREE.HemisphereLight(0xe3dcff,0x584c64,2));
const key=new THREE.DirectionalLight(0xffe7c8,2);key.position.set(3,7,-5);scene.add(key);
const architecture=new THREE.Group();scene.add(architecture);
mesh(architecture,[11,.2,9],[0,-.1,0],0x343044);
mesh(architecture,[11,3.5,.2],[0,1.75,4.4],0x28273b);
mesh(architecture,[.2,3.5,9],[-5.4,1.75,0],0x28273b);
for(let i=0;i<40;i++){
  const star=new THREE.Mesh(new THREE.SphereGeometry(.022,6,6),new THREE.MeshBasicMaterial({color:0xded4b8}));
  star.position.set(-5+((i*17)%97)/10,.45+((i*31)%27)/10,4.27);scene.add(star);
}
const controllers=new Map(),receipts=[];
let host,busy=false,disposed=false;
const get=(actor,seat)=>controllers.get(actor+'|'+seat);
const status=(message,state)=>{el('status').textContent=message;el('status').dataset.state=state;};
const read=()=>({visitors:visitors.map(v=>({id:v.id,scale:host.world.store.get(v.id).object.scale.x,
  position:host.world.physics.getPosition(v.id),seats:seatDesigns.map(d=>({id:d.id,...get(v.id,d.id).read()}))})),receipts:structuredClone(receipts)});
function registeredActions(design){
  return ['sit','stand'].map(name=>({name,description:name==='sit'?'坐到该实体座位':'从该实体座位起身',
    available:({actor})=>Boolean(get(actor,design.id)),
    execute:(_args,{actor,signal})=>get(actor,design.id)[name]({signal}),
    verify:(_evidence,{actor})=>{
      const value=get(actor,design.id)?.read();
      return {verified:name==='sit'?value?.posture==='seated'&&value?.evidence?.supported===true:value?.posture==='standing',
        kind:'kinematic-supported-posture',physicsVerified:false};
    }}));
}
async function command(actor,interaction){
  const job=host.scene.interact({actor,...interaction});
  const terminal=await host.scene.waitJob(job.id);
  const verification=terminal.result?.value?.verification??terminal.result?.verification??terminal.verification;
  receipts.push({actor,action:interaction.name??interaction.action,status:terminal.status,verified:verification?.status==='verified'});
  if(terminal.status!=='succeeded'||(interaction.action==='invoke'&&verification?.status!=='verified'))
    throw Error(JSON.stringify(terminal.result??terminal.error??terminal));
}
async function run(name){
  if(busy)return;
  busy=true;el('sit').disabled=el('stand').disabled=true;
  status(name==='sit'?'访客沿地面走向各自座位…':'起身并释放座位…','busy');
  try{
    for(const visitor of visitors){
      const controller=get(visitor.id,visitor.seat);
      if(name==='sit'&&controller.read().posture!=='seated')
        await command(visitor.id,{action:'navigate',position:controller.approachPosition()});
      await command(visitor.id,{action:'invoke',target:visitor.seat,name});
    }
    status(name==='sit'?'两位访客均已坐稳。':'两位访客均已起身。','done');
  }catch(error){status(error.message,'error');}
  finally{busy=false;el('sit').disabled=el('stand').disabled=false;}
}
try{
  host=await attachNativeScene({scene,camera,renderer,autoStart:false,staticMeshes:[architecture],
    name:'天文馆休息廊',onFixedStep:(dt,tick)=>{for(const c of controllers.values())c.update(dt,tick);}});
  for(const design of seatDesigns){
    const group=new THREE.Group();group.name=design.label;group.position.fromArray(design.position);group.rotation.y=design.yaw;
    scene.add(group);for(const p of design.parts)mesh(group,p.size,p.position,p.color);
    host.scene.native.bindComponent({id:design.id,object:group,
      physics:{body:'fixed',colliders:seatColliders(design)},semantic:{label:design.label,
        read:()=>({visitors:visitors.map(v=>({actor:v.id,...get(v.id,design.id)?.read()}))})},actions:registeredActions(design)});
  }
  for(const v of visitors){
    const added=await host.scene.addModel({id:v.id,asset:'builtin://agent',
      transform:{position:v.start,quaternion:[0,0,0,1],scale:v.scale}});
    if(added.status!=='succeeded')throw Error('VISITOR_ADD_FAILED');
    for(const d of seatDesigns)controllers.set(v.id+'|'+d.id,createPosture({THREE,world:host.world,actorId:v.id,benchId:d.id,seat:seatSlot(d)}));
  }
  renderer.setAnimationLoop(timestamp=>{if(!disposed){host.scene.frame(timestamp);renderer.render(scene,camera);}});
  el('sit').disabled=el('stand').disabled=false;el('sit').onclick=()=>run('sit');el('stand').onclick=()=>run('stand');
  window.planetariumLounge=Object.freeze({read});status('场景就绪。','ready');
}catch(error){status(error.message,'error');}
window.addEventListener('pagehide',event=>{if(event.persisted)return;disposed=true;renderer.setAnimationLoop(null);resize.disconnect();
  controllers.forEach(c=>c.dispose());host?.close();scene.traverse(o=>{o.geometry?.dispose();o.material?.dispose?.();});renderer.dispose();});
