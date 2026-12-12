import {it,expect} from 'vitest';
import * as T from 'three';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';

async function fixture(kind='door'){
  const scene=new T.Scene(),subject=new T.Group();
  subject.name=kind;
  const panel=new T.Mesh(new T.BoxGeometry(.8,1,.06));
  panel.position.x=.4;
  subject.add(panel);scene.add(subject);
  const host=await attachNativeScene({scene,camera:new T.PerspectiveCamera(),
    renderer:{render(){},extensions:{has:()=>false}},autoStart:false});
  return {host,scene,subject,native:host.scene.native,
    target:{nodePath:'0',objectUuid:subject.uuid,proposedMass:1}};
}

it('runs forward and return in a temporary solver and rejects a blocked direction without modifying native geometry',async()=>{
  const {host,scene,native,target,subject}=await fixture();
  try{
    const first=await native.probeJoint(target);
    expect(first).toMatchObject({status:'joint-probed',obstacleMeshes:0,successful:2,executable:false});
    expect(first.trials[0]).toMatchObject({origin:'authored-edge',reversible:true});
    const obstacle=new T.Mesh(new T.BoxGeometry(.3,2,.2));
    obstacle.position.set(.5,0,-.32);scene.add(obstacle);
    const blocked=await native.probeJoint(target);
    expect(blocked.obstacleMeshes).toBe(1);
    expect(blocked.successful).toBe(1);
    expect(blocked.trials.find(t=>t.travel<0).actions.every(a=>a.settled&&a.moved)).toBe(true);
    expect(blocked.trials.find(t=>t.travel>0).passed).toBe(false);
    expect(host.world.physics.entries.size).toBe(0);
    expect(subject.rotation.y).toBe(0);
    expect(subject.children[0].parent).toBe(subject);
  }finally{host.close();}
});

it('checks drawer travel and rejects concurrent or outdated probes',async()=>{
  const {host,native,target,subject}=await fixture('drawer');
  try{
    const result=await native.probeJoint(target);
    expect(result.trials[0].joint.type).toBe('prismatic');
    expect(result.successful).toBe(2);
    const inFlight=native.probeJoint(target);
    await expect(native.probeJoint(target)).rejects.toThrow('JOINT_PROBE_BUSY');
    subject.position.x+=2;
    await expect(inFlight).rejects.toThrow('JOINT_SCENE_CHANGED');
    await expect(native.probeJoint({...target,objectUuid:'old'})).rejects.toThrow('CONFLICT');
  }finally{host.close();}
});

it('requires an explicit complete list of stationary siblings for nested furniture',async()=>{
  const {host,native,subject,scene}=await fixture();
  try{
    const assembly=new T.Object3D(),frame=new T.Group();
    const back=new T.Mesh(new T.BoxGeometry(.2,.5,.05));
    const side=new T.Mesh(new T.BoxGeometry(.1,.5,.05));
    frame.add(back);frame.position.z=-2;side.position.x=-2;
    assembly.add(subject,frame,side);scene.add(assembly);
    const target=native.semantics.scan({query:'door'}).items[0];
    const report=await native.probeJoint({...target,proposedMass:1});
    const bind=fixedSiblingUuids=>native.bindProbedJoint({id:'cabinet',report,trialIndex:0,fixedSiblingUuids});
    for(const list of [undefined,[],[frame.uuid],[frame.uuid,frame.uuid],[frame.uuid,subject.uuid]]){
      expect(()=>bind(list)).toThrow('FIXED_BASE_REQUIRED');
    }
    back.userData.agentscapeDynamic=true;
    expect(()=>bind([frame.uuid,side.uuid])).toThrow('NATIVE_STATIC_MESH_UNSUPPORTED');
    delete back.userData.agentscapeDynamic;
    expect(host.world.physics.entries.size).toBe(0);
    bind([frame.uuid,side.uuid]);
    expect(host.world.entities.get('cabinet').manifest.physics.colliders).toHaveLength(2);
  }finally{host.close();}
});

it('binds an approved trial to the original door and verifies real agent motion',async()=>{
  const scene=new T.Scene(),base=new T.Group(),door=new T.Group();
  base.position.set(.9,.8,0);base.name='Cabinet';door.name='CabinetDoor';
  const back=new T.Mesh(new T.BoxGeometry(.4,.4,.4));
  back.position.set(.25,-.42,-.4);
  const mesh=new T.Mesh(new T.BoxGeometry(.5,.42,.05));mesh.position.x=.25;
  door.add(mesh);base.add(back,door);scene.add(base);
  const floor=new T.Mesh(new T.BoxGeometry(10,.2,10));floor.position.y=-.1;scene.add(floor);
  const host=await attachNativeScene({scene,camera:new T.PerspectiveCamera(),autoStart:false,
    renderer:{render(){},extensions:{has:()=>false}},walkableMesh:floor});
  try{
    const api=host.scene,native=api.native;
    const target=native.semantics.scan({query:'door'}).items[0];
    const report=await native.probeJoint({...target,proposedMass:.5});
    const trialIndex=report.trials.findIndex(t=>t.passed);
    expect(trialIndex).toBeGreaterThanOrEqual(0);
    const options={id:'cabinet',trialIndex,report};
    expect(()=>native.bindProbedJoint({...options,report:structuredClone(report)})).toThrow('NOT_APPROVED');
    const initial=back.position.x;back.position.x=.6;
    expect(()=>native.bindProbedJoint(options)).toThrow('SCENE_CHANGED');
    back.position.x=initial;
    report.trials[trialIndex].joint.limits=[0,5];
    native.bindProbedJoint(options);
    expect(()=>native.bindProbedJoint(options)).toThrow('NOT_APPROVED');
    await api.addModel({id:'worker',asset:'builtin://agent',position:[0,0,0]});
    for(let i=0;i<90;i++)api.step();
    const value=Math.sign(report.trials[trialIndex].travel)*.45;
    const job=api.interact({action:'invoke',actor:'worker',target:'cabinet',partName:'panel',
      name:'rotateJoint',source:'native-physics',args:{target:value}});
    for(let i=0;i<1200&&api.getJob(job.id).status==='running';i++){api.step();await Promise.resolve();}
    const done=await api.waitJob(job.id);
    expect(done,JSON.stringify(done)).toMatchObject({status:'succeeded',result:{value:{physicsVerified:true}}});
    expect(door.rotation.y).toBeCloseTo(value,1);
    expect(api.verify([{id:'receipt',kind:'interaction-verified',targetId:'cabinet',partName:'panel',
      capability:'ROTATEJOINT',source:'native-physics'}]).verification.status).toBe('verified');
  }finally{host.close();}
});
