import * as THREE from 'three';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
import {StudioLiveBridgeClient} from '../../apps/studio/bridge/StudioLiveBridgeClient.js';
import {createLifeDistrict} from '../../modules/world/content/lifeDistrict.js';
import {createDistrictProject} from '../../apps/life/district.js';
import {assetManifests} from '../../modules/asset/registry/manifests/index.js';
import {builtinAssetFactories} from '../../modules/asset/loading/builtins/BuiltinAssets.js';
const AUTHOR='life_m3_author', REVIEWER='life_m3_reviewer', CUP='life_m3_sample', DECOY='life_m3_other';
const stage=document.getElementById('stage'),el=id=>document.getElementById(id);
const scene=new THREE.Scene(),district=createLifeDistrict(),project=createDistrictProject();
scene.add(district.root);scene.background=new THREE.Color(district.rendering.background);
const camera=new THREE.PerspectiveCamera(45,1,.05,100);
camera.position.fromArray(district.camera.position);camera.lookAt(...district.camera.target);
const renderer=new THREE.WebGLRenderer({antialias:true});stage.append(renderer.domElement);
const resize=new ResizeObserver(()=>{const {clientWidth:w,clientHeight:h}=stage;if(w&&h){renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();}});resize.observe(stage);
const final=project.objects.find(o=>o.id==='creation_studio_desk')??project.objects.find(o=>o.id==='home_desk');
const finalX=final.transform.position[0];
let host,bridge,stopAudit,stopped=false,auditing=false,decoyStart=null;
const audit={authorPickup:null,handoff:null,authorClear:null,reviewerPickup:null,delivered:null,prematurePickup:false,decoyMoved:false};
const clearance={legacyCenter:null,returnBay:null};
const status=(text,state)=>{el('status').textContent=text;el('status').dataset.state=state;};
const supported=(piece,target)=>host.world.semantic.relation({subject:piece,predicate:'ON',object:target,surfaceId:'top'}).truth==='true';
const sample=tick=>{
  if(!auditing)return;
  const world=host.world,a=world.interactions.heldByAgent(AUTHOR),b=world.interactions.heldByAgent(REVIEWER);
  if(a===CUP&&audit.authorPickup===null)audit.authorPickup=tick;
  if(audit.authorPickup!==null&&a!==CUP&&b!==CUP&&audit.handoff===null&&supported(CUP,'cafe_guest_table'))audit.handoff=tick;
  const authorPosition=world.physics.getPosition(AUTHOR);
  if(audit.handoff!==null&&audit.authorClear===null&&authorPosition&&a!==CUP&&authorPosition[0]<-1&&authorPosition[2]>.1)audit.authorClear=tick;
  // Compare the earlier center condition and the stricter bay condition on the
  // very same committed solver tick. Only sample near the boundary; no trace loop.
  if(audit.handoff!==null&&a!==CUP&&authorPosition&&!clearance.returnBay&&authorPosition[0]<-.5&&authorPosition[2]>-.1){
    const center=world.spatial.getBounds(AUTHOR).center;
    const evidence=()=>({tick,solver:[...authorPosition],center});
    if(!clearance.legacyCenter&&center[0]<-1&&center[2]>.1)clearance.legacyCenter=evidence();
    if(Math.hypot(center[0]+1.6,center[2]-.55)<.3)clearance.returnBay=evidence();
  }
  if(b===CUP&&audit.reviewerPickup===null){audit.reviewerPickup=tick;if(audit.handoff===null||audit.authorClear===null)audit.prematurePickup=true;}
  if(audit.reviewerPickup!==null&&b!==CUP&&a!==CUP&&audit.delivered===null&&supported(CUP,final.id))audit.delivered=tick;
  const p=world.physics.getPosition(DECOY);if(!p||Math.hypot(...p.map((v,i)=>v-decoyStart[i]))>.05||a===DECOY||b===DECOY)audit.decoyMoved=true;
};
async function bind(id,asset,label,position,carry=false,tint=null){
  const manifest=assetManifests[asset],factory=builtinAssetFactories[asset];
  if(!manifest||!factory)throw Error('UNSUPPORTED_LIFE_FIXTURE_ASSET:'+asset);
  const object=await factory();object.name=label;object.position.fromArray(position);
  if(tint!==null)object.traverse(o=>{if(o.isMesh)o.material.color.setHex(tint);});
  scene.add(object);host.scene.native.bindComponent({id,object,semantic:{label},physics:{...manifest.physics,...(carry?{carryable:true}:{})},
    ...(manifest.surfaces?{surfaces:manifest.surfaces}:{})});
}
const criteria=[
  {id:'sample-final-support',kind:'relation-exists',subject:CUP,predicate:'ON',object:final.id,surfaceId:'top'},
  {id:'sample-released',kind:'state-equals',targetId:CUP,stateKey:'held',source:'native-physics',value:false},
  {id:'other-stays-on-bar',kind:'relation-exists',subject:DECOY,predicate:'ON',object:'cafe_station',surfaceId:'top'}
];
const proof=()=>({physical:host.scene.verify(criteria).value,audit:structuredClone(audit),clearance:structuredClone(clearance),
  finalSupport:final.id,finalX,positions:[AUTHOR,REVIEWER].map(id=>({id,position:host.world.physics.getPosition(id)})),
  held:[AUTHOR,REVIEWER].map(id=>host.world.interactions.heldByAgent(id))});
try {
  host=await attachNativeScene({scene,camera,renderer,autoStart:false,colliders:district.colliders,name:'晨光街区居民协作',environmentId:'life-resident-collaboration',onFixedStep:()=>{}});
  // The actual Life fixture's authored meshes/asset physics, not a substitute room. Native binding deliberately opts into scoped manipulation.
  for(const item of project.objects){
    const asset=item.asset.replace('builtin://','');
    if(asset==='agent')continue;
    await bind(item.id,asset,item.id,item.transform.position);
  }
  await bind(CUP,'cup','青色咖啡样品',[-1.6,1.08,-1.45],true,0x68a8a2);
  await bind(DECOY,'cup','橙色备用样品',[-2.35,1.08,-1.95],true,0xe0a375);
  for(const [id,pos,angle] of [[AUTHOR,[-1.6,0,-.5],0],[REVIEWER,[.4,0,.7],Math.PI/4]]){
    const added=await host.scene.addModel({id,asset:'builtin://agent',transform:{position:pos,quaternion:new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),angle).toArray(),scale:1}});
    if(added.status!=='succeeded')throw Error('RESIDENT_ADD_FAILED:'+JSON.stringify(added));
  }
  for(let i=0;i<120;i++)host.scene.step();
  if(!supported(CUP,'cafe_station')||!supported(DECOY,'cafe_station'))throw Error('INITIAL_SUPPORT_UNVERIFIED');
  decoyStart=host.world.physics.getPosition(DECOY);auditing=true;
  // onFixedStep runs before locomotion/physics, with the upcoming tick.
  // Keep per-step native binding reconciliation; audit after the clock advances.
  stopAudit=host.scene.subscribeSimulationStep(()=>sample(host.world.simulation.tick));
  renderer.setAnimationLoop(t=>{if(!stopped){host.scene.frame(t);renderer.render(scene,camera);}});
  const port=Number(new URLSearchParams(location.search).get('mcpPort'));
  if(['127.0.0.1','localhost'].includes(location.hostname)&&Number.isInteger(port)&&port>=1024&&port<=65535){
    bridge=new StudioLiveBridgeClient({scene:host.scene,world:host.world,standalone:true,serverUrl:'http://127.0.0.1:'+port});
    bridge.subscribe(()=>{el('mcp-state').textContent=bridge.snapshot().status==='connected'?'已连接':'未连接';});
    el('mcp').onclick=()=>bridge.setAutoEnabled(!bridge.snapshot().autoEnabled,{persist:false});el('mcp').disabled=false;
  }
  window.lifeCollaboration=Object.freeze({proof,goal:()=>({finalSupport:final.id,finalX})});
  status('街区就绪','ready');
}catch(error){status(error.code||error.message,'error');console.error(error);}
window.addEventListener('pagehide',e=>{if(e.persisted)return;stopped=true;renderer.setAnimationLoop(null);bridge?.dispose();stopAudit?.();resize.disconnect();host?.close();renderer.dispose();});
