import * as THREE from 'three';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
import {TemporalEvidence} from '../../modules/world/verification/TemporalEvidence.js';
const BOX=size=>({shape:'box',halfExtents:size.map(n=>n/2)});
const PRODUCER='west-operator',RECEIVER='east-operator';
const SIGNAL='handoff.ready';
function mesh(parent,label,size,position,color){
  const object=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshStandardMaterial({color,roughness:.68}));
  object.name=label;object.position.fromArray(position);parent.add(object);return object;
}
export function handoffScenario(seed){
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw Error('HANDOFF_SEED_INVALID');
  let n=seed>>>0;const next=()=>n=(Math.imul(n,1664525)+1013904223)>>>0;
  const id=()=> 'item-'+next().toString(16).padStart(8,'0');
  const flip=next()&1,slots=[-4.5,-2.6];
  const pieces=[{id:id(),rack:id(),label:'青玉样品',color:0x6ca58c,x:slots[flip]},
    {id:id(),rack:id(),label:'赤陶样品',color:0xc87d68,x:slots[1-flip]}];
  const target=pieces[next()>>>31],other=pieces.find(s=>s!==target);
  const tray=id(),delivery=id(),bell=id();
  const criteria=[
    {id:'final-delivery',kind:'relation-exists',subject:target.id,predicate:'ON',object:delivery,surfaceId:'top'},
    {id:'other-at-home',kind:'relation-exists',subject:other.id,predicate:'ON',object:other.rack,surfaceId:'top'},
    {id:'released',kind:'state-equals',targetId:target.id,stateKey:'held',source:'native-physics',value:false}
  ];
  return {seed,pieces,target,other,tray,delivery,bell,criteria,
    goal:'西室操作员 '+PRODUCER+'：找到'+target.label+'，放到西室交接台，放稳后回到初始位置附近等待。东室操作员 '+RECEIVER+'：先在东室等待；只有亲自听到 handoff.ready 后才出发，绕过隔墙找到交接台，重新观察并把该样品搬到东室接收台。另一个样品不得搬动。两个角色分别调用 actor 感知；不要查看全局对象表或编辑坐标。'};
}
export async function createHearingHandoff({seed,scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(44,1,.05,60),renderer}={}){
  const scenario=handoffScenario(seed),fixed=new THREE.Group();scene.add(fixed);
  mesh(fixed,'Workshop floor',[13,.2,12],[0,-.1,0],0xa59791);
  mesh(fixed,'Acoustic partition',[.35,2.65,6.2],[0,1.325,0],0x665770);
  mesh(fixed,'North wall',[13,2.4,.18],[0,1.2,-5.9],0x82758a);
  let host;
  // The evaluator reads real held/support state, not the issued action request
  // or agent's explanation. Its clock and observations remain outside MCP.
  const events=['producerPickup','handoff','emitted','receiverHeard','receiverDeparted','receiverPickup','wrongPickup','otherMoved','wrongActor'];
  const temporalCriteria=[
    {id:'producer-physical-handoff',kind:'sequence',events:['producerPickup','handoff']},
    {id:'receiver-heard-before-departure-and-pickup',kind:'sequence',events:['producerPickup','handoff','emitted','receiverHeard','receiverDeparted','receiverPickup'],allowSameTickAfter:['receiverHeard']},
    {id:'no-wrong-pickup-or-return-to-producer',kind:'never',events:['wrongPickup','otherMoved','wrongActor']}
  ];
  let monitor=null;
  let receiverStart=null,otherStart=null;
  const supported=(piece,surface)=>host.world.semantic.relation({subject:piece,predicate:'ON',object:surface,surfaceId:'top'}).truth==='true';
  const tickAudit=tick=>{
    if(!host||!monitor)return;monitor.step(tick);
    const world=host.world,heldA=world.interactions.heldByAgent(PRODUCER),heldB=world.interactions.heldByAgent(RECEIVER);
    if(heldA===scenario.other.id||heldB===scenario.other.id)monitor.record('wrongPickup',tick);
    const receiverPosition=world.physics.getPosition(RECEIVER),otherPosition=world.physics.getPosition(scenario.other.id);
    if(!receiverPosition||!otherPosition||!world.physics.getPosition(scenario.target.id)||!world.physics.getPosition(PRODUCER))monitor.invalidate();
    if(receiverStart&&receiverPosition&&Math.hypot(receiverPosition[0]-receiverStart[0],receiverPosition[2]-receiverStart[2])>.35)
      monitor.record('receiverDeparted',tick);
    if(otherStart&&otherPosition&&Math.hypot(...otherPosition.map((value,i)=>value-otherStart[i]))>.05)monitor.record('otherMoved',tick);
    if(heldA===scenario.target.id){
      if(monitor.at('receiverPickup')!==null)monitor.record('wrongActor',tick);
      monitor.record('producerPickup',tick);
    }
    if(heldB===scenario.target.id)monitor.record('receiverPickup',tick);
    if(monitor.at('producerPickup')!==null&&monitor.at('handoff')===null&&heldA!==scenario.target.id&&heldB!==scenario.target.id&&supported(scenario.target.id,scenario.tray)){
      monitor.record('handoff',tick);
      world.timeline.schedule(tick+1,{kind:'sound',source:scenario.bell,category:SIGNAL,radius:12,ticks:2400});
    }
  };
  host=await attachNativeScene({scene,camera,renderer:renderer??{render(){},extensions:{has:()=>false}},autoStart:false,
    staticMeshes:[fixed],name:'Acoustic handoff workshop',environmentId:'hearing-handoff',onFixedStep:(dt,tick)=>tickAudit(tick)});
  function bind(id,label,size,pos,color,{carry=false,support=false}={}){
    const object=mesh(scene,label,size,pos,color);
    host.scene.native.bindComponent({id,object,semantic:{label},
      physics:{body:carry?'dynamic':'fixed',...(carry?{mass:.6,carryable:true,manipulable:true}:{}),colliders:[BOX(size)]},
      ...(support?{surfaces:[{id:'top',localPosition:[0,size[1]/2,0],size:[size[0],size[2]]}]}:{})});
    return object;
  }
  const subscriptions=[];
  try{
    bind('east-passage','南端通道标记',[.21,1.25,.21],[1.5,.625,3.2],0xd8b475);
    bind('west-passage','西室南端标记',[.21,1.25,.21],[-1.5,.625,3.2],0xd8b475);
    bind(scenario.tray,'西室交接台',[1.25,.8,1.25],[-1.6,.4,-.8],0xb39aba,{support:true});
    bind(scenario.bell,'交接提示铃',[.24,.28,.24],[-.77,1.22,-.8],0xdfbb70);
    bind(scenario.delivery,'东室接收台',[1.25,.8,1.25],[3.7,.4,1.2],0xa2bbc0,{support:true});
    for(const piece of scenario.pieces){
      bind(piece.rack,'样品架',[1.25,.8,1.25],[piece.x,.4,-3.5],0x796b83,{support:true});
      bind(piece.id,piece.label,[.26,.24,.24],[piece.x,.932,-3.12],piece.color,{carry:true});
    }
    for(const [id,position] of [[PRODUCER,[-3.9,0,1.8]],[RECEIVER,[3.8,0,4.8]]]){
      const added=await host.scene.addModel({id,asset:'builtin://agent',position});
      if(added.status!=='succeeded')throw Error('HANDOFF_ACTOR_FAILED');
    }
    subscriptions.push(host.world.events.on('simulation.reset',()=>monitor?.invalidate()),
    host.world.events.on('simulation.restored',()=>monitor?.invalidate()),
    host.world.events.on('timeline.sound',event=>{
      if(monitor&&event.source===scenario.bell&&event.category===SIGNAL)monitor.record('emitted',event.tick);
    }),host.world.events.on('perception.sound',event=>{
      if(monitor&&event.actorId===RECEIVER&&monitor.at('emitted')!==null&&event.sounds.some(s=>s.source===scenario.bell&&s.category===SIGNAL&&s.emittedTick===monitor.at('emitted')))
        monitor.record('receiverHeard',event.tick);
    }));
    for(let i=0;i<120;i++)host.scene.step();
    for(const piece of scenario.pieces)if(!supported(piece.id,piece.rack))throw Error('HANDOFF_INITIAL_SUPPORT_UNVERIFIED');
    monitor=new TemporalEvidence({startTick:host.world.simulation.tick,events});
    receiverStart=host.world.physics.getPosition(RECEIVER);
    otherStart=host.world.physics.getPosition(scenario.other.id);
    const verify=()=>{
      const physical=host.scene.verify(scenario.criteria).value;
      const temporal=monitor.evaluate(temporalCriteria,host.world.simulation.tick);
      const historical=temporal.checks;
      const audit={...temporal.coverage.first,wrongPickup:monitor.at('wrongPickup')!==null,otherMoved:monitor.at('otherMoved')!==null,wrongActor:monitor.at('wrongActor')!==null};
      const checks=[...physical.checks,...historical],verifiedCount=checks.filter(c=>c.verified).length;
      return {value:{status:verifiedCount===checks.length?'world-accepted':'world-incomplete',checks,verifiedCount,failedCount:checks.length-verifiedCount,audit,temporalCoverage:temporal.coverage}};
    };
    return {host,scene,camera,actorIds:[PRODUCER,RECEIVER],goal:scenario.goal,seed,criteria:structuredClone(scenario.criteria),verify,
      close(){subscriptions.forEach(off=>off());host.close();scene.traverse(o=>{o.geometry?.dispose();o.material?.dispose?.();});}};
  }catch(error){subscriptions.forEach(off=>off());host.close();throw error;}
}
