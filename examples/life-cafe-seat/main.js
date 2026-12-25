import * as THREE from 'three';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
import {createSeatPosture} from '../../application/native-scene/NativeSeatPosture.js';
import {StudioLiveBridgeClient} from '../../apps/studio/bridge/StudioLiveBridgeClient.js';
const el=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const scene=new THREE.Scene();scene.background=new THREE.Color(0x654b38);
const camera=new THREE.PerspectiveCamera(42,1,.05,50);camera.position.set(7,6,-8);camera.lookAt(0,.5,0);
const renderer=new THREE.WebGLRenderer({antialias:true});el('stage').append(renderer.domElement);
const resize=new ResizeObserver(()=>{const {clientWidth:w,clientHeight:h}=el('stage');if(w&&h){renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();}});resize.observe(el('stage'));
const mesh=(parent,size,pos,color)=>{const o=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshStandardMaterial({color,roughness:.8}));o.position.fromArray(pos);parent.add(o);return o;};
scene.add(new THREE.HemisphereLight(0xffe5bf,0x453528,2.2));const light=new THREE.DirectionalLight(0xffffff,2);light.position.set(3,6,-4);scene.add(light);
const room=new THREE.Group();scene.add(room);mesh(room,[10,.2,8],[0,-.1,0],0x99856b);mesh(room,[10,3,.2],[0,1.5,3.9],0xe1bc92);
mesh(room,[4,1,.8],[-2,.5,2.8],0x63412c);
const seats=[{id:'window-stool',x:-2,color:0x956a41},{id:'counter-stool',x:2,color:0x51776a}];
const actors=[{id:'guest-agent',pos:[-2,0,-1.65]},{id:'resident-player',pos:[2,0,-1.65]},{id:'staff-npc',pos:[-3.8,0,-1.3]}];
const controls=new Map(),receipts=[];let host,bridge,awning,disposed=false;
const get=(actor,target)=>controls.get(actor+'|'+target);
const status=(msg,state)=>{el('status').textContent=msg;el('status').dataset.state=state;};
const request=(actor,target,name)=>({action:'invoke',actor,target,name,source:'project',args:{}});
async function act(actor,target,name){
  let receipt;
  try {const job=host.scene.interactActor(request(actor,target,name));receipt=await host.scene.waitJob(job.id);}
  catch(error){receipt={status:'failed',error:error.code||error.message};}
  receipts.push({actor,target,name,status:receipt.status,verification:receipt.result?.verification?.status});
  return receipt;
}
const read=()=>({actors:actors.map(a=>({id:a.id,position:host.world.physics.getPosition(a.id),seats:seats.map(s=>({target:s.id,...get(a.id,s.id).read()}))})),receipts:structuredClone(receipts)});
async function local(actor,select){
  const seated=seats.find(s=>get(actor,s.id).read().posture==='seated');
  const target=seated?.id??select();
  if(!target)return status('没有可见座位','rejected');
  const result=await act(actor,target,seated?'stand':'sit');status(result.status,result.status);
}
try{
  host=await attachNativeScene({scene,camera,renderer,autoStart:false,staticMeshes:[room],environmentId:'life-cafe-seat',name:'咖啡馆休息时间',onFixedStep:(dt,tick)=>{for(const c of controls.values())c.update(dt,tick);}});
  const parts=[{size:[.54,.07,.47],pos:[0,.305,0]},...[-.20,.20].map(x=>({size:[.08,.27,.40],pos:[x,.135,0]}))];
  for(const seat of seats){
    const group=new THREE.Group();group.position.x=seat.x;scene.add(group);parts.forEach(p=>mesh(group,p.size,p.pos,seat.color));
    host.scene.native.bindComponent({id:seat.id,object:group,physics:{body:'fixed',colliders:parts.map(p=>({shape:'box',halfExtents:p.size.map(v=>v/2),translation:p.pos}))},
      semantic:{label:seat.id,read:()=>({})},actions:['sit','stand'].map(name=>({name,actorAccess:name==='sit'?'visible':'self',
        available:({actor})=>get(actor,seat.id)?.read().posture===(name==='sit'?'standing':'seated'),
        execute:(_args,{actor,signal})=>get(actor,seat.id)[name]({signal,approach:name==='sit'}),
        verify:(_ev,{actor})=>{const state=get(actor,seat.id).read();return {verified:name==='sit'?state.posture==='seated'&&state.evidence?.supported===true:state.posture==='standing',kind:'kinematic-supported-posture',physicsVerified:false};}
      }))});
  }
  for(const a of actors){
    const out=await host.scene.addModel({id:a.id,asset:'builtin://agent',transform:{position:a.pos,quaternion:[0,1,0,0],scale:1}});
    if(out.status!=='succeeded')throw Error(JSON.stringify(out));
    for(const s of seats)controls.set(a.id+'|'+s.id,createSeatPosture(host,{actorId:a.id,seatId:s.id,slot:{localPosition:[0,.34,0],floorOffset:.34,width:.54,depth:.47,standingOffset:.60}}));
  }
  renderer.setAnimationLoop(t=>{if(!disposed){host.scene.frame(t);renderer.render(scene,camera);}});
  el('player').onclick=()=>local('resident-player',()=> 'counter-stool');
  // A local deterministic NPC policy uses its own observation, not owner state.
  el('npc').onclick=()=>local('staff-npc',()=>host.scene.observeAgents({actorIds:['staff-npc'],view:'actor'}).observations[0]?.observations.find(o=>o.actionHints?.some(h=>h.name==='sit'&&h.actorAccess==='visible'))?.id);
  el('awning').onclick=()=>{if(awning){host.world.physics.removeObject('cafe-low-awning');awning.removeFromParent();awning.geometry.dispose();awning.material.dispose();awning=null;}
    else {const p=host.world.physics.getPosition('guest-agent');awning=mesh(scene,[.6,.2,.6],[p[0],1.5,p[2]],0xd3a16a);host.world.physics.addObject('cafe-low-awning',{physics:{body:'fixed',mass:1,colliders:[{shape:'box',halfExtents:[.3,.1,.3]}]}},awning);}};
  if(['127.0.0.1','localhost'].includes(location.hostname)&&params.has('mcpPort')){
    const port=Number(params.get('mcpPort'));if(!Number.isInteger(port)||port<1024||port>65535)throw Error('INVALID_PORT');
    bridge=new StudioLiveBridgeClient({scene:host.scene,world:host.world,standalone:true,serverUrl:'http://127.0.0.1:'+port});
    bridge.subscribe(()=>{el('mcp-state').textContent=bridge.snapshot().status==='connected'?'已连接':'未连接';});
    el('mcp').onclick=()=>bridge.setAutoEnabled(!bridge.snapshot().autoEnabled,{persist:false});el('mcp').disabled=false;
  }
  for(const id of ['player','npc','awning'])el(id).disabled=false;
  window.cafeSeat=Object.freeze({read});status('场景就绪','ready');
}catch(error){status(error.code||error.message,'error');}
window.addEventListener('pagehide',e=>{if(e.persisted)return;disposed=true;renderer.setAnimationLoop(null);resize.disconnect();bridge?.dispose();for(const c of controls.values())c.dispose();host?.close();renderer.dispose();});
