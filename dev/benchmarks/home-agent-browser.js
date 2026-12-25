// Trusted fixture module. The policy runs in Node and cannot access the page or these IDs.
import * as THREE from 'three';
import {openHome} from '../../examples/interactive-home/home.js';
import {createHomePerception} from '../../examples/interactive-home/perception.js';
import {hasDeskContact} from './home-workspace-judge.mjs';

const places=[
  ['Kitchen doorway',[-3,0,1]],['Kitchen aisle',[-3,0,-.15]],['Pantry aisle',[-5,0,-.65]],
  ['Living doorway',[-3,0,5.3]],['Living aisle',[-3,0,4.45]],['Reading nook',[-4,0,2]],
  ['Study doorway',[2,0,1.4]],['Study aisle',[2.15,0,-.95]],
  ['East hallway',[4,0,3.7]],['Window aisle',[4,0,1.2]]
].map(([label,position])=>({label,position}));

async function drive(api,operation) {
  // Only advance the real fixed-step solver while a command is outstanding; reads never step.
  const timer=setInterval(()=>{for(let i=0;i<8;i++)api.step();},4);
  try{return await operation();}finally{clearInterval(timer);}
}

export async function createCase(goal,variant,blind=false,turnCase=false) {
  const alt=variant==='relocated', absent=variant==='unavailable';
  const layout=alt?{desk:[3.35,.4,-1.60],seat:[-4.45,.145,2.65],light:[-2.5,1.6,-1.55],
    cabinet:[4.5,0,.8],spawn:[-3.6,0,1.2]}:{};
  if(blind){layout.spawn=alt?[-2.35,0,1.35]:[-3.3,0,.75];if(alt)layout.cabinet=[-4.6,0,-2.35];}
  if(turnCase)layout.spawn=[-2,0,-3.15]; // Facing away from the switch; no walk is necessary.
  if(absent)layout.without=({2:'cabinet',5:'seat',7:'desk'})[goal];
  const renderer=new THREE.WebGLRenderer({antialias:false});
  let home;
  try{
    home=await openHome({renderer,cupRoom:absent&&[3,4,8].includes(goal)?'missing':alt?'living':'kitchen',layout,baseURL:'/'});
    const {api,world,bulb}=home;
    const lampPresent=!(absent&&goal===6);
    if(lampPresent){
      const switchBox=new THREE.Mesh(new THREE.BoxGeometry(.24,.28,.1),new THREE.MeshBasicMaterial({color:0xFFFFCC}));
      switchBox.position.copy(bulb.position);switchBox.position.y=.95;home.host.add(switchBox);
      const reach=()=>{const p=world.physics.getPosition('helper');return p&&Math.hypot(p[0]-switchBox.position.x,p[2]-switchBox.position.z)<1.6;};
      api.native.bindComponent({id:'home-switch',object:switchBox,physics:{body:'fixed',colliders:'mesh-bounds'},
        semantic:{label:'Kitchen light switch'},actions:[{name:'turnOff',available:()=>bulb.visible&&reach(),
        execute:async(_,{actor,signal})=>{
          if(!reach())throw Error('SWITCH_OUT_OF_REACH');
          return world.projectCapabilities.execute({actor,target:'kitchen-lamp',name:'turnOff'},{signal});},
        verify:()=>({verified:!bulb.visible,kind:'live-three-light'})}]});
    }
    if(goal===1&&!absent) {
      // Real prismatic drawer and independent actual solver coordinate.
      const built=await api.addModel({id:'storage',asset:'builtin://industrial_cabinet',position:alt?[.8,0,3.75]:[-.5,0,-2.8],level:'physical'});
      if(built.status!=='succeeded')throw Error('Industrial cabinet failed admission');
    }
    if(goal===0&&absent){
      const [x,y,z]=world.physics.getPosition('cupboard');
      world.physics.addEnvironment([{shape:'box',halfExtents:[.22,.9,.22],translation:[x-.64,y+1,z+1.05]}],{id:'closed-pantry-doorstop'});
    }
    if(goal===2&&!absent) {
      const outcome=await drive(api,async()=>api.waitJob(api.interact({action:'open',actor:'helper',target:'cupboard',partName:'door'}).id));
      if(outcome.status!=='succeeded')throw Error('Could not establish the initial open door');
    }
    for(let i=0;i<30;i++)api.step();
    const perception=createHomePerception({api,world,actor:'helper',places});
    function verify(){
      let evidence,passed=false,reason;
      if(goal<=2) {
        const target=goal===1?'storage':'cupboard',part=goal===1?'upper_drawer':'door';
        const state=world.store.has(target)?api.inspect(target).actions.find(a=>a.partName===part&&a.state)?.state:null;
        const coordinate=Number.isFinite(state?.coordinate)?state.coordinate:null,desired=goal===1?.45:goal===0?-1.35:0;
        passed=coordinate!==null&&Math.abs(coordinate-desired)<(goal===1?.04:.08);
        evidence={part,coordinate,desired};reason=coordinate===null?'MISSING_ARTICULATION':'JOINT_OUTSIDE_TARGET';
      } else if(goal===3){
        const held=world.interactions.heldByAgent('helper')??null;
        const kinematic=held==='blue-cup'&&world.physics.manipulationBody(held)?.body==='kinematic';
        evidence={cupPresent:Boolean(home.host.getObjectByName('Blue cup')),holdingBlueCup:held==='blue-cup',kinematic};passed=kinematic;reason='CUP_NOT_HELD';
      } else if(goal===4||goal===8){
        const check=api.verify([{id:'desk-contact',kind:'relation-exists',subject:'blue-cup',predicate:'ON',object:'study-desk',surfaceId:'top'}]).value.checks[0];
        const support={verified:check.verified,truth:check.truth,evidenceKind:check.evidenceKind??null,contactCount:check.evidence?.contacts?.length??0,geometrySupported:check.evidence?.geometry?.supported===true};
        evidence={cupPresent:Boolean(home.host.getObjectByName('Blue cup')),support,lightOn:bulb.visible,emptyHands:!world.interactions.heldByAgent('helper')};
        passed=hasDeskContact(support)&&evidence.emptyHands&&(goal!==8||!bulb.visible);
        reason=!hasDeskContact(support)?'NO_VERIFIED_DESK_CONTACT':'LIGHT_OR_INVENTORY_MISMATCH';
      } else if(goal===5){
        const seat=home.posture?.read();
        evidence={seatPresent:Boolean(home.posture),posture:seat?.posture??null,supported:seat?.evidence?.supported===true,seatId:seat?.seatId??null};
        passed=evidence.posture==='seated'&&evidence.supported&&evidence.seatId==='living-seat';reason='SEAT_NOT_SUPPORTING_ACTOR';
      } else if(goal===6){
        evidence={lightOn:bulb.visible,powered:home.lamp.read().powered,switchPresent:lampPresent};passed=lampPresent&&!evidence.lightOn&&evidence.powered===false;reason='LIGHT_STILL_ON';
      } else {
        const a=world.physics.getPosition('helper'),b=world.physics.getPosition('study-desk');
        const distance=a&&b?Math.hypot(a[0]-b[0],a[2]-b[2]):null;
        evidence={distance};passed=distance!==null&&distance<1.45;reason=b?'DESK_OUT_OF_REACH':'DESK_MISSING';
      }
      return {passed,reason:passed?'VERIFIED':reason,evidence};
    }
    if(verify().passed)throw Error('INVALID_FIXTURE_ALREADY_SATISFIED');
    const lifetime=new AbortController();
    return {observe:()=>perception.observe(),act:input=>drive(api,()=>perception.act({...input,signal:lifetime.signal})),verify,
      cancel:()=>lifetime.abort(),close(){lifetime.abort();home.close();renderer.dispose();renderer.forceContextLoss();}};
  }catch(e){home?.close();renderer.dispose();renderer.forceContextLoss();throw e;}
}
