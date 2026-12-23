import {setImmediate} from 'node:timers/promises';
import * as THREE from 'three';
import {expect,test} from 'vitest';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
import {createFixedStepAction} from '../../modules/world/runtime/behavior/FixedStepAction.js';

const goal=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),Math.PI/2);
const failure=code=>Object.assign(new Error(code),{code});

async function exercise(blocked){
  const scene=new THREE.Scene(),floor=new THREE.Mesh(new THREE.BoxGeometry(8,.2,8),new THREE.MeshBasicMaterial());
  floor.position.y=-.1;scene.add(floor);
  const dial=new THREE.Mesh(new THREE.BoxGeometry(1,.10,.12),new THREE.MeshBasicMaterial());
  dial.position.set(0,1,0);scene.add(dial);
  let barrier,host;
  if(blocked){
    barrier=new THREE.Mesh(new THREE.BoxGeometry(.20,.50,.20),new THREE.MeshBasicMaterial());
    barrier.position.set(0,1,.46);scene.add(barrier);
  }
  const id='signal-dial',actor='operator';
  const pose=()=>new THREE.Quaternion(...host.world.physics.getRotation(id));
  const read=()=>({angleError:pose().angleTo(goal)});
  const runner=createFixedStepAction({
    maxSeconds:2,maxTicks:120,
    reserveMovement:(who,owner)=>host.world.locomotion.reserveMovement(who,owner),
    onCancel(job,error){dial.quaternion.copy(pose());runner.finish(job,{error});}
  });
  function update(dt,tick){
    runner.step(dt,tick,job=>{
      const measured=pose();
      if(measured.angleTo(goal)<.003){
        runner.finish(job,{value:{angleError:measured.angleTo(goal)}});
        return;
      }
      // Fixed angular increments are checked at each solver pose; this is
      // not a claim of mathematical continuous rotational collision detection.
      const next=new THREE.Quaternion(...job.start).slerp(goal,Math.min(1,job.fixedStep.seconds/.6));
      const clear=host.world.physics.checkBodyMotion(id,dial.position.toArray(),next.toArray());
      if(!clear.clear)throw failure('DIAL_MOVEMENT_BLOCKED');
      dial.quaternion.copy(next);
    });
  }
  try{
    host=await attachNativeScene({scene,camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}},
      autoStart:false,staticMeshes:[floor],onFixedStep:update});
    host.scene.native.bindComponent({id,object:dial,physics:{body:'kinematic',colliders:[{shape:'box',halfExtents:[.5,.05,.06]}]},
      semantic:{label:'手动信号转盘',read},actions:[{
        name:'align-antenna',description:'逐步转动信号转盘四分之一圈并检查实际刚体角度',
        available:({actor:who})=>who===actor&&!runner.active,
        execute:(_,{actor:who,signal})=>runner.begin(who,{start:pose().toArray()},{signal}),
        verify:({before,after,value})=>({verified:before.angleError>1.4&&after.angleError<.003&&value.angleError<.003,
          kind:'solver-angle-readback',physicsVerified:true})
      }]});
    if(barrier)host.scene.native.bindComponent({id:'dial-blocker',object:barrier,
      physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.10,.25,.10]}]},semantic:{label:'固定挡块'}});
    const added=await host.scene.addModel({id:actor,asset:'builtin://agent',position:[-1.5,0,0]});
    expect(added.status).toBe('succeeded');
    for(let i=0;i<4;i++)host.scene.step();
    const started=host.scene.interact({action:'invoke',actor,target:id,name:'align-antenna'});
    for(let i=0;i<150&&host.scene.getJob(started.id).status==='running';i++){
      host.scene.step();if(i%12===0)await setImmediate();else await Promise.resolve();
    }
    const result=await host.scene.waitJob(started.id);
    expect(runner.active).toBeNull();
    if(blocked){
      expect(result.status).toBe('failed');
      expect(result.result.verification.status).not.toBe('verified');
      expect(result.result.diagnostics.some(d=>d.code==='DIAL_MOVEMENT_BLOCKED')).toBe(true);
      expect(pose().angleTo(goal)).toBeGreaterThan(.05);
    }else{
      expect(result.status).toBe('succeeded');
      expect(result.result.verification.status).toBe('verified');
      expect(pose().angleTo(goal)).toBeLessThan(.003);
    }
    const release=host.world.locomotion.reserveMovement(actor,Symbol('after-dial'));
    expect(release).toBeTypeOf('function');release();
  }finally{runner.dispose();host?.close();for(const mesh of [floor,dial,barrier].filter(Boolean)){mesh.geometry.dispose();mesh.material.dispose();mesh.removeFromParent();}}
}
test('an unknown capability uses the same executor to physically rotate a new dial',()=>exercise(false),20000);
test('a real fixed collider stops the dial, rejects the receipt and releases the actor',()=>exercise(true),20000);
