import {createFixedStepAction} from '../../modules/world/runtime/behavior/FixedStepAction.js';

// The fixed structural colliders belong to the native host, not streamed visuals.
export function createObservatoryPhysics({THREE,scene}){
  const start=[-20,0,0],target=[53,0,0],bridgeTarget=[0,0,0],actorId='observer',stationId='observatory-control',stationAction='record';
  const architecture=new THREE.Group(),controls=new THREE.Group();
  architecture.name='Observatory fixed architecture';controls.name='Observatory apparatus';
  scene.add(architecture,controls);
  const resources=new Set();
  const mat=color=>{const m=new THREE.MeshStandardMaterial({color,roughness:.8});resources.add(m);return m;};
  const stone=mat(0x958b82),deck=mat(0x655b58),metal=mat(0x575064),accent=mat(0xd9a959),wall=mat(0xa79cab),roof=mat(0x5b4e63);
  function box(parent,name,w,h,d,x,y,z,material){
    const geo=new THREE.BoxGeometry(w,h,d);resources.add(geo);
    const mesh=new THREE.Mesh(geo,material);mesh.name=name;mesh.position.set(x,y,z);parent.add(mesh);return mesh;
  }
  // Slight overlaps at the two bank seams preserve a continuous walkable surface.
  box(architecture,'West bank',84,.3,18,-54,-.15,0,stone);
  box(architecture,'East bank',84,.3,18,54,-.15,0,stone);
  box(architecture,'Bridge deck',24.4,.24,2.8,0,-.12,0,deck);
  for(const z of [-1.48,1.48])box(architecture,'Bridge rail',24.4,.9,.16,0,.45,z,metal);
  // Open front and road axis. These walls and roof are real fixed colliders.
  box(architecture,'Observatory platform',12,.16,9,57,-.08,0,wall);
  box(architecture,'North wall',12,4,.22,57,2,-4.5,wall);
  box(architecture,'South wall',12,4,.22,57,2,4.5,wall);
  box(architecture,'East wall',.25,4,9,63,2,0,wall);
  box(architecture,'Upper observation deck',9,.3,9,58.5,4.15,0,roof);
  box(architecture,'Instrument plinth',.7,.8,.8,54.2,.4,0,metal);
  const pad=box(controls,'Measurement key',.46,.12,.46,54.2,.92,0,accent);
  const gate=box(controls,'Closed bridge barrier',.26,2.5,3.1,0,1.25,0,roof);
  gate.visible=false;
  let host,gateHandle,revision=0,record=null,disposed=false;
  const travel=.075,rest=.92;
  const fail=code=>Object.assign(new Error(code),{code});
  const pos=id=>host?.world.physics.getPosition(id)??null;
  const near=()=>{const a=pos(actorId);return a&&Math.hypot(a[0]-target[0],a[2]-target[2])<1.25;};
  const bridgeRay=()=>host?.world.physics.raycast([-1,1,0],[1,1,0],{excludeIds:[actorId,stationId]})??null;
  const bridgeSupport=()=>host?.world.physics.raycast([0,.35,0],[0,-.35,0],{excludeIds:[actorId,stationId,'observatory-bridge-barrier']})??null;
  const atRest=()=>{const p=pos(stationId);return Boolean(p&&Math.abs(p[1]-rest)<.02);};
  const runner=createFixedStepAction({
    reserveMovement:(actor,owner)=>host?.world.locomotion.reserveMovement(actor,owner),
    maxTicks:120,maxSeconds:2,
    error:kind=>fail({cancelled:'OBSERVATORY_ACTUATION_ABORTED',disposed:'OBSERVATORY_CLOSED',
      timeout:'OBSERVATORY_ACTUATION_TIMEOUT',movement:'OBSERVATORY_ACTOR_MOVING'}[kind]??'OBSERVATORY_KEY_UNAVAILABLE'),
    onCancel(job,error){
      // Do not mint a record while cancelling. The native fixed step
      // synchronizes the key back to rest; availability checks its solver pose.
      pad.position.y=rest;
      runner.finish(job,{error});
    }
  });
  const read=()=>({actor:pos(actorId),key:pos(stationId),blocked:Boolean(gateHandle),revision,record,
    actionActive:Boolean(runner.active),bridgeRay:bridgeRay()?.id??null,bridgeSupported:bridgeSupport()?.environment===true});
  function available(actor){return actor===actorId&&!disposed&&!runner.active&&near()&&atRest();}
  function onFixedStep(dt,tick){
    runner.step(dt,tick,job=>{
      if(!near())throw fail('OBSERVATORY_ACTUATION_ABORTED');
      const elapsed=job.fixedStep.seconds;
      if(elapsed<=.22)pad.position.y=rest-travel*Math.min(1,elapsed/.18);
      else if(elapsed<=.42){
        const p=pos(stationId);
        if(p)job.measured=Math.max(job.measured,rest-p[1]);
        pad.position.y=rest-travel;
      }else if(elapsed<=.64)pad.position.y=rest-travel*(1-Math.min(1,(elapsed-.42)/.18));
      else{
        pad.position.y=rest;
        const p=pos(stationId);
        if(job.measured<.06||!p||Math.abs(p[1]-rest)>.02)throw fail('OBSERVATORY_KEY_TRAVEL_UNVERIFIED');
        revision++;record={revision,tick,travel:job.measured,returned:Math.abs(p[1]-rest)<.02,kind:'kinematic-key-readback'};
        runner.finish(job,{value:record});
      }
    });
  }
  function install(value){
    host=value;
    host.scene.native.bindComponent({id:stationId,object:pad,semantic:{label:'观测记录键',read},
      physics:{body:'kinematic',colliders:[{shape:'box',halfExtents:[.23,.06,.23]}]},
      actions:[{name:stationAction,description:'从现场触发仪器记录键，真实运动并回读键位',
        available:({actor})=>available(actor),
        execute:(_,{actor,signal})=>{
          if(!available(actor))throw fail('OBSERVATORY_KEY_UNAVAILABLE');
          return runner.begin(actor,{measured:0},{signal});
        },
        verify:({before,after,value})=>({verified:Boolean(value?.travel>=.06&&value.returned&&after.revision>before.revision&&near()),
          kind:'kinematic-key-readback',physicsVerified:true})}]});
  }
  function setBlocked(value){
    if(!host)throw fail('OBSERVATORY_NOT_READY');
    if(Boolean(gateHandle)===Boolean(value))return;
    if(value){
      gate.visible=true;
      try{gateHandle=host.scene.native.bindComponent({id:'observatory-bridge-barrier',object:gate,
        semantic:{label:'封桥挡板'},physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.13,1.25,1.55]}]}});}
      catch(error){gate.visible=false;throw error;}
    }else{gateHandle.remove();gateHandle=null;gate.visible=false;}
  }
  function dispose(){if(disposed)return;disposed=true;runner.dispose();architecture.removeFromParent();controls.removeFromParent();for(const r of resources)r.dispose();}
  return {start,target,bridgeTarget,actorId,stationId,stationAction,staticMeshes:[architecture],onFixedStep,install,setBlocked,read,dispose};
}
