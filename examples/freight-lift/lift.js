import {createFixedStepAction} from './fixed-step-action.js';

const LIFT='freight_platform', BOX='freight_crate', BARRIER='freight_upper_barrier', GATE='freight_lower_gate', UPPER_GATE='freight_upper_gate';
const HEIGHT=1.8, BASE=-.08, SIZE=.40, MID=1.005;
const fail=(code,details)=>Object.assign(new Error(code),{code,details});
const rounded=p=>p?.map(v=>Math.round(v*10000)/10000);

export function createFreightLift({THREE,scene,loadCargoVisual=null}) {
  const root=new THREE.Group(), architecture=new THREE.Group();
  root.name='Freight workshop'; architecture.name='Freight floors and shaft';
  scene.add(root,architecture);
  const mat=color=>new THREE.MeshStandardMaterial({color,roughness:.72});
  const floor=mat(0x8e6955), metal=mat(0x594563), wood=mat(0xb2804e), warning=mat(0xe3a54d);
  const mesh=(parent,name,dimensions,at,material)=>{
    const m=new THREE.Mesh(new THREE.BoxGeometry(...dimensions),material);
    m.name=name;m.position.fromArray(at);m.receiveShadow=m.castShadow=true;
    parent.add(m);return m;
  };
  mesh(architecture,'Loading yard',[5,.20,4],[0,-.10,-2],floor);
  mesh(architecture,'Receiving mezzanine',[5,.22,2.8],[0,HEIGHT-.11,3.41],floor);
  mesh(architecture,'Shaft safety floor',[2,.15,2.03],[0,-.58,1.00],metal);
  for(const side of [-1,1]){
    const x=side*1.04;
    mesh(architecture,'Shaft running rail',[.09,2.25,2],[x,.83,1],metal);
    mesh(architecture,'Mezzanine guard rail',[.10,.82,2.8],[side*2.45,HEIGHT+.41,3.41],metal);
    mesh(architecture,'Mezzanine safety return',[1.38,.82,.10],[side*1.75,HEIGHT+.41,2.06],metal);
    mesh(root,'Loading edge paint',[.78,.005,.035],[side*.58,.005,-.15],warning);
  }
  const part=(id,name,size,at,material,body,other={})=>({
    id,object:mesh(root,name,size,at,material),
    physics:{body,friction:.65,colliders:[{shape:'box',halfExtents:size.map(v=>v/2)}],...other}
  });
  const cargoSize=[.52,SIZE,.48];
  const lift=part(LIFT,'Moving steel deck',[1.94,.16,1.966],[0,BASE,MID],metal,'kinematic');
  const box=part(BOX,'Dynamic freight crate',cargoSize,[0,SIZE/2+.03,-.65],wood,'dynamic',
    {mass:6});
  const barrier=part(BARRIER,'Upper jam fixture',[1.75,.8,.20],[1.6,HEIGHT+.40,2.22],warning,'kinematic');
  const gate=part(GATE,'Lower shaft gate',[1.94,1.35,.10],[2.1,.675,-.08],metal,'kinematic');
  const upperGate=part(UPPER_GATE,'Upper shaft gate',[1.94,1.35,.10],[0,HEIGHT+.675,2.10],metal,'kinematic');
  for(const side of [-1,1])
    mesh(lift.object,'Deck edge paint',[.04,.006,1.94],[side*.90,.08,0],warning);
  for(const y of [-.14,.14])
    mesh(box.object,'Crate strap',[.535,.027,.495],[0,y,0],metal);
  let visual=null, replacing=false;
  let world=null,last=null,state='lower',blocked=false;
  const runner=createFixedStepAction({
    reserveMovement:(actor,owner)=>world.locomotion.reserveMovement(actor,owner),
    maxTicks:1800,
    error:kind=>{
      if(kind==='timeout'||kind==='invalid-step')return fail('LIFT_NO_PROGRESS',{phase:runner.active?.phase});
      return fail({occupied:'LIFT_OCCUPIED',unavailable:'LIFT_NOT_READY',recovery:'LIFT_NOT_READY',
        movement:'LIFT_ACTOR_MOVING'}[kind]??'LIFT_CANCELLED');
    },
    onCancel:(task,error)=>finish(task,error)
  });
  const busy=()=>Boolean(runner.active||runner.retained);
  const start=[0,.02,-1.31], rival=[-1.65,.02,-1.45], target=[0,HEIGHT,3.06];
  const retrieve=id=>world?.physics.getPosition(id);
  // A stale lease stops the runner without touching a replacement actor.
  // Its old "lower" label cannot overrule the elevated physical deck.
  const needsReset=()=>{
    if(!world||busy())return false;
    const deckY=retrieve(LIFT)?.[1],dockY=BASE+(state==='upper'?HEIGHT:0);
    return state==='needs-recovery'||!Number.isFinite(deckY)||Math.abs(deckY-dockY)>.003;
  };
  const snapshot=()=>({state:needsReset()?'needs-reset':state,owner:runner.active?.actor??runner.retained?.actor??null,phase:runner.active?.phase??null,
    lift:rounded(retrieve(LIFT)),cargo:rounded(retrieve(BOX)),
    cargoVisual:visual?{kind:'external-glb',meshes:visual.meshes}: {kind:'procedural'},last,blocked});
  const canRide=actor=>!runner.disposed&&!replacing&&!busy()&&!needsReset()&&state==='lower'&&Boolean(retrieve(actor));

  // A capsule uses supported displacement, not contact-force physics. The crate
  // is dynamic: only the solver may move it during the vertical trip.
  const support=(id,point,half,span=.14)=>world.physics.raycast(
    [point[0],point[1]-half+.10,point[2]],[point[0],point[1]-half-span,point[2]],{excludeId:id});
  const cargoContact=(targetId)=>world.physics.articulationContacts(BOX,'$root').find(c=>
    (targetId ? c.target.objectId===targetId : c.target.kind==='environment') && c.activeContactCount>0);
  const supported=(actor,a,c)=>support(actor,a,0)?.id===LIFT&&support(BOX,c,SIZE/2)?.id===LIFT;
  const beingCarried=(actor,a,c)=>supported(actor,a,c)&&Math.abs(a[0])<.77&&Math.abs(c[0])<.70&&
    a[2]>.12&&a[2]<1.76&&c[2]>.26&&c[2]<1.74;

  function finish(task,error=null) {
    if(runner.active!==task)return;
    world.physics.cancelCharacterMovement(task.actor);
    const onDeck=retrieve(LIFT)?.[1]>BASE+.003;
    const keep=Boolean(error&&onDeck&&task.everRaised);
    state=keep?'needs-recovery':error||task.recovering?'lower':'upper';
    last={ok:!error,...(error?{code:error.code,detail:error.details??null}:{}),
      phase:task.phase,actor:task.actor,recovered:!error&&task.recovering,needsRecovery:keep,
      trace:task.trace,cargoContacts:task.contacts,pushes:task.pushes,position:rounded(retrieve(task.actor)),
      cargo:rounded(retrieve(BOX)),platform:rounded(retrieve(LIFT))};
    runner.finish(task,error?{error,retain:keep}:{value:structuredClone(last)});
  }

  function begin(actor,{signal,recovering=false}={}) {
    if(runner.disposed||signal?.aborted)throw fail('LIFT_CANCELLED');
    if(runner.active||(!recovering&&runner.retained))throw fail('LIFT_OCCUPIED');
    if(recovering ? runner.retained?.actor!==actor : !canRide(actor))throw fail('LIFT_NOT_READY');
    if(!recovering){
      const a=retrieve(actor),c=retrieve(BOX);
      if(!a||!c||Math.abs(a[0]-c[0])>.18||a[2]>=c[2]||c[2]-a[2]>1.1||Math.abs(a[1])>.12)
        throw fail('LIFT_APPROACH_REQUIRED');
    }
    return runner.begin(actor,{phase:recovering?'down':'load',phaseTicks:0,trace:[],
      contacts:0,pushes:0,everRaised:recovering},{signal,recovering});
  }

  function moveActor(job,delta,ignoreIds=[]) {
    const moved=world.physics.moveCharacter(job.actor,delta,{ignoreIds});
    if(!moved.success)throw fail('LIFT_CHARACTER_SWEEP_FAILED');
    return moved;
  }
  function phase(job,next){job.phase=next;job.phaseTicks=0;}
  function push(job,a,c,dt,goal) {
    world.physics.faceCharacter(job.actor,[0,0,1]);
    const distance=c[2]-a[2];
    const near=distance>.40&&distance<.71&&Math.abs(a[0]-c[0])<.15&&Math.abs(a[1]-(c[1]-SIZE/2))<.13;
    if(c[2]<goal&&near&&world.physics.getMotion(BOX)?.linearVelocity?.[2]<.68) {
      if(world.physics.applyImpulse(BOX,[0,0,6*12*dt]))job.pushes++;
    }
    if(c[2]<goal){
      const ahead=[a[0],a[1],a[2]+.055];
      let surface=support(job.actor,ahead,0);
      if(!surface){
        const nearEdge=support(job.actor,[ahead[0],ahead[1],ahead[2]-.035],0);
        const farEdge=support(job.actor,[ahead[0],ahead[1],ahead[2]+.035],0);
        if(nearEdge&&farEdge&&Math.abs(nearEdge.point[1]-farEdge.point[1])<.026)surface=farEdge;
      }
      if(!surface||!(surface.environment||surface.id===LIFT)||Math.abs(surface.point[1]-a[1])>.11)
        throw fail('LIFT_WALK_SUPPORT_MISSING',{position:a});
      const correction=Math.max(-.012,Math.min(.012,surface.point[1]+.041-a[1]));
      moveActor(job,[0,correction,Math.max(0,Math.min(1.02*dt,distance-.55))]);
    }
  }

  function vertical(job,a,c,p,dy) {
    if(!beingCarried(job.actor,a,c))throw fail('LIFT_SUPPORT_LOST');
    const next=point=>[point[0],point[1]+dy,point[2]];
    for(const [id,point,excluded] of [[LIFT,p,[job.actor,BOX]],[job.actor,a,[LIFT,BOX]],[BOX,c,[LIFT,job.actor]]]){
      const clearance=world.physics.checkBodyMotion(id,next(point),null,{excludeIds:excluded});
      if(!clearance.clear)throw fail('LIFT_VERTICAL_BLOCKED',{id,clearance});
    }
    const moved=moveActor(job,[0,dy,0],[LIFT]);
    if(Math.abs(moved.movement[1]-dy)>.004){
      world.physics.cancelCharacterMovement(job.actor);
      throw fail('LIFT_CHARACTER_NOT_CARRIED');
    }
    lift.object.position.y=p[1]+dy;
    gate.object.position.x=p[1]+dy>BASE+.025?0:2.1;
    upperGate.object.position.x=0;
    if(dy>0)job.everRaised=true;
  }

  function update(dt,tick) {
    runner.step(dt,tick,(job,step)=>{
      const a=retrieve(job.actor),c=retrieve(BOX),p=retrieve(LIFT);
      if(!a||!c||!p)throw fail('LIFT_BODY_MISSING');
      job.phaseTicks++;
      if(job.phaseTicks>720)throw fail('LIFT_NO_PROGRESS',{phase:job.phase});
      if(job.fixedStep.ticks%8===1)job.trace.push({actor:rounded(a),cargo:rounded(c),platform:rounded(p),phase:job.phase});
      if(job.phase==='load'){
        if(c[2]<1.37)return push(job,a,c,step,1.37);
        if(!beingCarried(job.actor,a,c))throw fail('LIFT_NOT_LOADED',{actor:a,cargo:c,platform:p});
        if(cargoContact(LIFT)&&world.physics.getMotion(BOX)?.linearSpeed<.14)phase(job,'up');
      }else if(job.phase==='up'||job.phase==='down'){
        if(cargoContact(LIFT))job.contacts++;
        const goal=(job.phase==='up'?HEIGHT:0)+BASE, remaining=goal-p[1];
        if(Math.abs(remaining)>.0001)return vertical(job,a,c,p,Math.sign(remaining)*Math.min(Math.abs(remaining),.57*step));
        if(job.phase==='down'){
          if(cargoContact(LIFT)&&beingCarried(job.actor,a,c)&&world.physics.getMotion(BOX)?.linearSpeed<.12&&a[1]<.11)return finish(job);
        }else if(cargoContact(LIFT)&&beingCarried(job.actor,a,c)){
          upperGate.object.position.x=2.1;
          phase(job,'exit');
        }
      }else{
        const approach=[c[0],c[1],c[2]+.23];
        const obstruction=world.physics.raycast(approach,[c[0],c[1],2.57],{excludeIds:[BOX,job.actor,LIFT]});
        if(c[2]<1.75&&obstruction?.id===BARRIER)throw fail('LIFT_EXIT_BLOCKED',{collider:obstruction.id});
        if(c[2]<3.42)push(job,a,c,step,3.42);
        if(a[2]>2.53&&c[2]>3.16&&world.physics.getMotion(BOX)?.linearSpeed<.12&&Math.abs(a[1]-HEIGHT)<.12&&support(job.actor,a,0)?.environment&&
            support(BOX,c,SIZE/2)?.environment&&cargoContact(null)&&job.contacts>30&&job.pushes>0)finish(job);
      }
    });
  }

  function verifyTrip(value,recovered) {
    const actor=value?.actor,a=retrieve(actor),c=retrieve(BOX),p=retrieve(LIFT);
    const aSupport=a&&support(actor,a,0), cSupport=c&&support(BOX,c,SIZE/2);
    const contact=cargoContact(recovered?LIFT:null);
    const verified=Boolean(value?.ok&&value.recovered===recovered&&p&&a&&c&&contact&&world.physics.getMotion(BOX)?.linearSpeed<.12&&
      (recovered ? Math.abs(p[1]-BASE)<.002&&a[1]<.11&&aSupport?.id===LIFT&&cSupport?.id===LIFT
        : Math.abs(p[1]-BASE-HEIGHT)<.002&&a[2]>2.53&&c[2]>3.16&&aSupport?.environment&&cSupport?.environment&&
          value.cargoContacts>30&&value.pushes>0));
    return {verified,kind:recovered?'freight-recovery':'freight-solver-evidence',physicsVerified:false,
      support:{actor:aSupport?.id??(aSupport?.environment?'environment':null),cargo:cSupport?.id??(cSupport?.environment?'environment':null),
        cargoActiveContacts:contact?.activeContactCount??0},positions:{actor:rounded(a),cargo:rounded(c),platform:rounded(p)}};
  }

  function disposeVisual(object) {
    if(!object)return;
    const geometries=new Set(),materials=new Set(),textures=new Set();
    object.traverse(node=>{
      if(node.geometry)geometries.add(node.geometry);
      for(const material of Array.isArray(node.material)?node.material:[node.material]){
        if(!material)continue;
        materials.add(material);
        for(const value of Object.values(material))if(value?.isTexture)textures.add(value);
      }
    });
    for(const resource of [...textures,...materials,...geometries])resource.dispose();
    object.removeFromParent();
  }

  async function replaceCargo(signal) {
    if(!loadCargoVisual||replacing||visual||busy()||needsReset()||runner.disposed)throw fail('FREIGHT_VISUAL_REPLACE_UNAVAILABLE');
    replacing=true;
    let candidate;
    try{
      candidate=await loadCargoVisual(signal);
      if(!candidate?.isObject3D)throw fail('FREIGHT_VISUAL_INVALID');
      if(runner.disposed||signal?.aborted||busy()||needsReset())throw fail('FREIGHT_VISUAL_REPLACE_CANCELLED');
      const bounds=new THREE.Box3().setFromObject(candidate);
      const size=bounds.getSize(new THREE.Vector3()).toArray();
      const center=bounds.getCenter(new THREE.Vector3()).toArray();
      let meshes=0;
      candidate.traverse(node=>{if(node.isMesh)meshes++;});
      if(!meshes||size.some(v=>!Number.isFinite(v)||v<.001||v>100))throw fail('FREIGHT_VISUAL_INVALID');
      const fit=new THREE.Group(),scale=size.map((value,i)=>cargoSize[i]/value);
      fit.scale.fromArray(scale);
      fit.position.fromArray(center.map((v,i)=>-v*scale[i]));
      fit.add(candidate);
      for(const child of box.object.children)child.visible=false;
      box.object.material.visible=false;
      box.object.add(fit);
      visual={fit,meshes};
      candidate=null;
      return {id:BOX,kind:'external-glb',meshes};
    }finally{
      replacing=false;
      disposeVisual(candidate);
    }
  }

  function serialize(){
    if(busy()||replacing||needsReset())throw fail('FREIGHT_SAVE_AT_DOCK_REQUIRED');
    return {state,blocked,external:!!visual};
  }

  async function restore(saved){
    if(!saved||!['lower','upper'].includes(saved.state)||typeof saved.blocked!=='boolean'||typeof saved.external!=='boolean')
      throw fail('FREIGHT_SAVE_INVALID');
    if(saved.external)await replaceCargo();
    state=saved.state;
    blocked=saved.blocked;
    barrier.object.position.x=blocked?0:1.6;
    const up=state==='upper';
    lift.object.position.y=BASE+(up?HEIGHT:0);
    gate.object.position.x=up?0:2.1;
    upperGate.object.position.x=up?2.1:0;
  }

  function install(host) {
    world=host.world;
    for(const p of [barrier,gate,upperGate])host.scene.native.bindComponent(p);
    host.scene.native.bindComponent({...box,...(loadCargoVisual?{
      semantic:{label:'可替换外观的货箱',read:()=>({style:visual?'external-glb':'procedural',meshes:visual?.meshes??0})},
      actions:[{name:'replace-visual',description:'用随作品附带的 GLB 替换货箱外观，保留原刚体和碰撞体',
        available:()=>!visual&&!busy()&&!replacing&&!needsReset(),
        execute:(_,{signal})=>replaceCargo(signal),
        verify:({before,after})=>({verified:before.style==='procedural'&&after.style==='external-glb'&&after.meshes>0,
          kind:'freight-cargo-visual-installed',physicsVerified:false})}]
    }:{})});
    host.scene.native.bindComponent({...lift,semantic:{label:'载货升降台',read:snapshot},actions:[
      {name:'deliver',description:'从装载区推箱登台，再随实体平台到二层卸货',available:({actor})=>canRide(actor),
        execute:(_,{actor,signal})=>begin(actor,{signal}),
        verify:({value})=>verifyTrip(value,false)},
      {name:'recover',description:'堵塞后让仍在平台的角色与货箱回到地面',available:({actor})=>!runner.active&&runner.retained?.actor===actor,
        execute:(_,{actor,signal})=>begin(actor,{signal,recovering:true}),
        verify:({value})=>verifyTrip(value,true)}
    ]});
  }
  return {start,rival,target,liftId:LIFT,cargoId:BOX,staticMeshes:[architecture],install,update,read:snapshot,begin,serialize,restore,
    setBlocked(value){
      if(busy()||needsReset()||state!=='lower')throw fail('LIFT_FIXTURE_BUSY');
      blocked=value===true;barrier.object.position.x=blocked?0:1.6;
    },
    dispose(){try{runner.dispose();}finally{disposeVisual(visual?.fit);visual=null;}}
  };
}
