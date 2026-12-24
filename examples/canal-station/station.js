import * as THREE from 'three';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
import {createFixedStepAction} from '../../modules/world/runtime/behavior/FixedStepAction.js';

const fail=(code,details)=>Object.assign(new Error(code),{code,details});
const dist=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const close=(a,b,d=.25)=>a&&dist(a,b)<=d;
const Y=-.08, DEPTH=1.84;
const material=color=>new THREE.MeshStandardMaterial({color,roughness:.65});
function box(parent,name,size,at,color){
  const m=new THREE.Mesh(new THREE.BoxGeometry(...size),material(color));
  m.name=name;m.position.fromArray(at);parent.add(m);return m;
}
function body(id,object,size,kind='kinematic'){
  return {id,object,physics:{body:kind,colliders:[{shape:'box',halfExtents:size.map(v=>v/2)}]}};
}
function createShuttle(scene,{id,label,x,near,far,cost}){
  const entry=[x,0,near-.8],exit=[x,0,far+.8];
  const initial=near+.96,end=far-.96;
  const size=[1.8,.16,DEPTH];
  const deck=body(id,box(scene,label,size,[x,Y,initial],0x816990),size);
  for(const side of [-1,1])box(deck.object,'Deck edge',[.04,.006,DEPTH],[side*.83,.083,0],0xe5bd72);
  const stopSize=[.44,.16,.16];
  const obstruction=body(id+'-stop',box(scene,'Maintenance stop',stopSize,[(x<0?-5.5:5.5),Y,far-.42],0xc87f55),stopSize);
  let world,revision=0,blocked=false,last=null,ready=true;
  const pos=id=>world?.physics.getPosition(id);
  const support=(actor,p)=>world.physics.raycast([p[0],p[1]+.12,p[2]],[p[0],p[1]-.18,p[2]],{excludeId:actor});
  const onDeck=(actor,p)=>p&&support(actor,p)?.id===id;
  const docked=z=>close(pos(id),[x,Y,z],.003);
  const deckClear=(actor,z)=>world.physics.checkBodyMotion(id,[x,Y,z],null,{excludeIds:[actor]}).clear;
  const runner=createFixedStepAction({
    reserveMovement:(actor,owner)=>world.locomotion.reserveMovement(actor,owner),
    maxTicks:1200,maxSeconds:20,
    onCancel:(job,error)=>finish(job,error)
  });
  // Maintenance takes effect immediately; unlocking still requires solver clearance.
  const available=actor=>ready&&!blocked&&!runner.active&&!runner.retained&&docked(initial)&&Boolean(pos(actor))&&
    !world.interactions?.heldByAgent(actor)&&deckClear(actor,end);
  function read(){
    return {position:pos(id),entry,exit,revision,blocked,owner:runner.active?.actor??runner.retained?.actor??null,
      state:runner.retained?'needs-recovery':runner.active?runner.active.phase:docked(initial)?'ready':docked(end)?'arrived':'needs-reset',last};
  }
  function finish(job,error=null){
    const a=pos(job.actor),p=pos(id);
    if(p)deck.object.position.fromArray(p);
    world.physics.cancelCharacterMovement(job.actor);
    const retain=Boolean(error&&onDeck(job.actor,a));
    if(error&&!retain)ready=docked(initial);
    last={ok:!error,actor:job.actor,recovered:job.recovering,code:error?.code??null,
      position:a,deck:p,rideTicks:job.rideTicks,supportSamples:job.supportSamples,needsRecovery:retain};
    runner.finish(job,error?{error,retain}:{value:last});
  }
  function begin(actor,expected,signal,recovering=false){
    if(recovering){
      if(runner.retained?.actor!==actor||!onDeck(actor,pos(actor))||!deckClear(actor,initial))throw fail('SHUTTLE_RECOVERY_UNAVAILABLE');
    }else{
      if(expected!==revision)throw fail('SHUTTLE_ROUTE_STALE');
      if(!available(actor)||!close(pos(actor),entry,.32))throw fail('SHUTTLE_APPROACH_OR_CLEARANCE');
    }
    const promise=runner.begin(actor,{phase:recovering?'ride':'board',rideTicks:0,supportSamples:0},{signal,recovering});
    revision++;
    return promise;
  }
  function move(actor,delta,ignoreIds=[]){
    const result=world.physics.moveCharacter(actor,delta,{ignoreIds});
    if(!result.success)throw fail('SHUTTLE_CHARACTER_SWEEP_FAILED');
    return result;
  }
  function walk(job,a,z,dt,dir){
    const delta=Math.max(-1.0*dt,Math.min(1.0*dt,z-a[2]));
    const p=[a[0],a[1],a[2]+delta];
    let hit=support(job.actor,p);
    if(!hit){
      const before=support(job.actor,[p[0],p[1],p[2]-.045]),after=support(job.actor,[p[0],p[1],p[2]+.045]);
      if(before&&after&&Math.abs(before.point[1]-after.point[1])<.025)hit=dir>0?after:before;
    }
    if(!hit||!(hit.environment||hit.id===id)||Math.abs(hit.point[1]-a[1])>.15)throw fail('SHUTTLE_SUPPORT_MISSING',{point:p});
    const dy=Math.max(-.012,Math.min(.012,hit.point[1]+.041-a[1]));
    const dx=Math.max(-.7*dt,Math.min(.7*dt,x-a[0]));
    world.physics.faceCharacter(job.actor,[0,0,dir]);
    const moved=move(job.actor,[dx,dy,delta]);
    if(Math.abs(delta)>.005&&Math.abs(moved.movement[2])<Math.abs(delta)*.2)throw fail('SHUTTLE_WALK_BLOCKED');
  }
  function update(dt,tick){
    runner.step(dt,tick,(job,step)=>{
      const a=pos(job.actor),p=pos(id);
      if(!a||!p)throw fail('SHUTTLE_BODY_MISSING');
      if(job.phase==='board'){
        if(Math.abs(a[2]-initial)<.035&&Math.abs(a[0]-x)<.08&&onDeck(job.actor,a)){job.phase='ride';return;}
        return walk(job,a,initial,step,1);
      }
      if(job.phase==='ride'){
        if(!onDeck(job.actor,a)||Math.abs(a[0]-x)>.32||Math.abs(a[2]-p[2])>.25)throw fail('SHUTTLE_SUPPORT_LOST');
        job.supportSamples++;
        const destination=job.recovering?initial:end,remaining=destination-p[2];
        if(Math.abs(remaining)<.001){job.phase='exit';return;}
        const dz=Math.sign(remaining)*Math.min(Math.abs(remaining),.7*step);
        const next=[p[0],p[1],p[2]+dz],actorNext=[a[0],a[1],a[2]+dz];
        if(!world.physics.checkBodyMotion(id,next,null,{excludeIds:[job.actor]}).clear||
           !world.physics.checkBodyMotion(job.actor,actorNext,null,{excludeIds:[id]}).clear)
          throw fail('SHUTTLE_TRAVEL_BLOCKED');
        const moved=move(job.actor,[0,0,dz],[id]);
        if(Math.abs(moved.movement[2]-dz)>.003)throw fail('SHUTTLE_CHARACTER_NOT_CARRIED');
        deck.object.position.fromArray(next);job.rideTicks++;return;
      }
      const landing=job.recovering?entry:exit;
      if(close(a,landing,.15)&&support(job.actor,a)?.environment&&docked(job.recovering?initial:end))
        return finish(job);
      walk(job,a,landing[2],step,job.recovering?-1:1);
    });
  }
  const verify=({value},{actor})=>({verified:value?.ok===true&&value.actor===actor&&
    value.supportSamples>0&&close(pos(actor),value.recovered?entry:exit,.15)&&support(actor,pos(actor))?.environment===true&&
    docked(value.recovered?initial:end),kind:'shuttle-solver-support-and-arrival',physicsVerified:false});
  return {id,entry,exit,update,read,
    bind(host){
      world=host.world;
      host.scene.native.bindComponent(obstruction);
      host.scene.native.bindComponent({...deck,semantic:{label,description:'实体横移渡台，先登台、随台移动，再走上对岸',read},actions:[
        {name:'cross',description:'从入口登上渡台，横移并步行到对岸',
          available:({actor})=>available(actor),
          route:({actor})=>available(actor)?{entry,exit,cost,args:{revision}}:null,
          parameters:{type:'object',properties:{revision:{type:'integer',minimum:0}},required:['revision'],additionalProperties:false},
          execute:({revision:expected},{actor,signal})=>begin(actor,expected,signal),verify},
        {name:'recover',description:'保留占用时沿渡台返回原岸',
          available:({actor})=>Boolean(actor&&runner.retained?.actor===actor),
          execute:(_,{actor,signal})=>begin(actor,null,signal,true),verify}
      ]});
    },
    setBlocked(value){
      if(runner.active||runner.retained||!docked(initial))throw fail('SHUTTLE_NOT_IDLE');
      blocked=Boolean(value);revision++;
      obstruction.object.position.x=blocked?x:(x<0?-5.5:5.5);
    },
    dispose(){runner.dispose();}
  };
}

export async function createCanalStation({renderer,scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(45,1,.05,80),blocked=[]}={}){
  const architecture=new THREE.Group();scene.add(architecture);
  for(const [name,z,length] of [['West service quay',-3.5,5],['Middle inspection island',4,4],['East sampling quay',11.5,5]])
    box(architecture,name,[8,.20,length],[0,-.10,z],0x997b68);
  // No collision geometry below these gaps: ordinary walking cannot cross.
  box(scene,'Water surface',[12,.03,24],[0,-.64,4],0x3c686e);
  const shuttles=[
    createShuttle(scene,{id:'north-shuttle',label:'西区近侧渡台',x:-2,near:-1,far:2,cost:2}),
    createShuttle(scene,{id:'south-shuttle',label:'西区远侧渡台',x:2,near:-1,far:2,cost:2}),
    createShuttle(scene,{id:'east-shuttle',label:'东区接驳渡台',x:0,near:6,far:9,cost:2})
  ];
  const actor='surveyor',start=[-2,0,-3.3],station=[1.5,0,12];
  const sensor=body('sampling-console',box(scene,'Water sampling console',[.5,.80,.4],[1.5,.40,12.65],0x9c829f),[.5,.80,.4],'fixed');
  const button=body('sample-button',box(scene,'Physical sampling key',[.12,.12,.12],[1.5,.98,12.65],0xd9b568),[.12,.12,.12]);
  let host,measured=false;
  const buttonPose=()=>host?.world.physics.getPosition(button.id);
  const press=createFixedStepAction({reserveMovement:(who,owner)=>host.world.locomotion.reserveMovement(who,owner),
    maxTicks:90,maxSeconds:1.5,onCancel:(job,error)=>{
      const p=buttonPose();if(p)button.object.position.fromArray(p);
      press.finish(job,{error});
    }});
  const buttonY=.98,pressedY=.905;
  function update(dt,tick){
    for(const shuttle of shuttles)shuttle.update(dt,tick);
    press.step(dt,tick,(job,step)=>{
      const p=buttonPose();
      if(!p)throw fail('SENSOR_POSE_MISSING');
      if(Math.abs(p[1]-pressedY)<.001){
        measured=true;press.finish(job,{value:{travel:buttonY-p[1]}});return;
      }
      const next=[p[0],Math.max(pressedY,p[1]-.15*step),p[2]];
      if(!host.world.physics.checkBodyMotion(button.id,next,null).clear)throw fail('SENSOR_BLOCKED');
      button.object.position.fromArray(next);
    });
  }
  try{
    host=await attachNativeScene({scene,camera,renderer:renderer??{render(){},extensions:{has:()=>false}},
      autoStart:false,staticMeshes:[architecture],name:'Canal water monitoring station',environmentId:'canal-station',onFixedStep:update});
    for(const shuttle of shuttles)shuttle.bind(host);
    host.scene.native.bindComponent(sensor);
    host.scene.native.bindComponent({...button,semantic:{label:'水质取样键',description:'抵达东岸后按下实体取样键',read:()=>({approach:station,measured,travel:buttonPose()?buttonY-buttonPose()[1]:null})},actions:[
      {name:'sample',description:'在水质站操作实体键，读回75mm行程',available:({actor:who})=>who===actor&&!measured&&!press.active&&close(host.world.physics.getPosition(who),station,.35),
        execute:(_,{actor:who,signal})=>press.begin(who,{},{signal}),
        verify:({after,value})=>({verified:after.measured&&Math.abs(after.travel-.075)<.002&&Math.abs(value.travel-.075)<.002,
          kind:'solver-sampling-key-travel',physicsVerified:false})}
    ]});
    const added=await host.scene.addModel({id:actor,asset:'builtin://agent',position:start});
    if(added.status!=='succeeded')throw fail('CANAL_ACTOR_FAILED');
    for(const id of blocked)shuttles.find(s=>s.id===id)?.setBlocked(true);
    for(let i=0;i<6;i++)host.scene.step();
    return {host,actor,station,scene,camera,shuttles,
      close(){press.dispose();shuttles.forEach(s=>s.dispose());host.close();scene.traverse(m=>{m.geometry?.dispose();m.material?.dispose?.();});}};
  }catch(error){press.dispose();shuttles.forEach(s=>s.dispose());host?.close();throw error;}
}
