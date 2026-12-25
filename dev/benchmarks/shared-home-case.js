// Trusted judge; policies receive only a port and the public objective.
import * as THREE from 'three';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
import {createSharedHome} from '../../examples/interactive-home/shared-home.js';
import {hasDeskContact} from './home-workspace-judge.mjs';

export async function createSharedHomeCase({createComputer}={}){
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  const box=(size,p)=>{const m=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshBasicMaterial());m.position.set(...p);scene.add(m);return m;};
  const floor=box([14,.2,14],[0,-.1,0]);
  const session=await attachNativeScene({scene,camera,renderer:{render(){},extensions:{has:()=>false}},
    staticMeshes:[floor],autoStart:false,environmentId:'shared-public-room'});
  const {scene:api,world}=session;
  let host,computer;
  const close=()=>{host?.close();session.close();scene.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});return computer?.close();};
  try{
    const [a,b,cup,desk]=Array.from({length:4},()=>'h_'+crypto.randomUUID());
    api.native.bindComponent({id:cup,object:box([.24,.28,.24],[0,.14,0]),semantic:{label:'Blue parcel'},
      physics:{body:'dynamic',mass:.3,carryable:true,colliders:'mesh-bounds'}});
    api.native.bindComponent({id:desk,object:box([1.1,.78,1.1],[1.85,.39,-.7]),semantic:{label:'Shared desk'},
      physics:{body:'fixed',colliders:'mesh-bounds'},surfaces:[{id:'top',localPosition:[0,.39,0],size:[1.1,1.1]}]});
    const places=[{label:'Public room entry',position:[0,0,3.7]},{label:'Desk aisle',position:[1.1,0,1.1]}];
    const owners=[a,b].map((actorId,i)=>({actorId,principal:{},places:[...places,
      {label:i?'East study entry':'West study entry',position:[i?4:-4,0,3.8]}]}));
    for(const [i,id] of [a,b].entries()){
      const job=await api.addModel({id,asset:'builtin://agent',position:[i ? .95 : -.95,0,2.45]});
      if(job.status!=='succeeded')throw Error('SHARED_ACTOR_ADMISSION_FAILED');
    }
    for(let i=0;i<60;i++)api.step();
    let donorHeld=false,contactSeen=false,recipientHeld=false;
    function state(){
      const body=world.physics.manipulationBody(cup)?.body;
      const carriedBy=id=>body==='kinematic'&&world.interactions.heldByAgent(id)===cup;
      const check=body==='dynamic'&&api.verify([{id:'desk-contact',kind:'relation-exists',subject:cup,predicate:'ON',object:desk,surfaceId:'top'}]).value.checks[0];
      const onDesk=Boolean(check&&hasDeskContact({verified:check.verified,truth:check.truth,evidenceKind:check.evidenceKind,
        contactCount:check.evidence?.contacts?.length??0,geometrySupported:check.evidence?.geometry?.supported===true}));
      return {a:carriedBy(a),b:carriedBy(b),onDesk};
    }
    function measure(before,after){
      if(after.a&&!after.b){donorHeld=true;contactSeen=false;}
      if(donorHeld&&before.a&&!after.a&&!after.b&&after.onDesk)contactSeen=true;
      // An older correct placement must not count if B actually collected it elsewhere.
      recipientHeld=Boolean(after.b&&!after.a&&(recipientHeld||contactSeen&&before.onDesk));
      if(!after.onDesk&&!recipientHeld)contactSeen=false;
    }
    const drive=async(run)=>{
      // With autoStart:false this is the sole clock; never advance it from competing policies.
      const before=state();
      const timer=setInterval(()=>{for(let i=0;i<6;i++)api.step();},2);
      try{const result=await run();measure(before,state());return result;}finally{clearInterval(timer);}
    };
    computer=createComputer?.(owners);
    host=createSharedHome({world,api,owners,drive,computer});
    return {objective:'Agent A: collect the blue parcel and place it on the shared desk. Agent B: receive it from that desk.',
      agents:owners.map(o=>host.bind(o.principal)),verify:()=>({passed:donorHeld&&contactSeen&&recipientHeld,
        donorHeld,deskContact:contactSeen,recipientHolding:recipientHeld}),close};
  }catch(e){await close();throw e;}
}
