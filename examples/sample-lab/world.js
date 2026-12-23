import * as THREE from 'three';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
import {createFixedStepAction} from '../../modules/world/runtime/behavior/FixedStepAction.js';

function randomizer(seed){
  let x=seed>>>0;
  return ()=>{x=(x+0x6D2B79F5)|0;let t=Math.imul(x^(x>>>15),1|x);t^=t+Math.imul(t^(t>>>7),61|t);return ((t^(t>>>14))>>>0)/4294967296;};
}
const fail=code=>Object.assign(new Error(code),{code});
const distance=(a,b)=>a&&b?Math.hypot(...a.map((n,i)=>n-b[i])):Infinity;
const shape=size=>({shape:'box',halfExtents:size.map(n=>n/2)});
const ROWS=[-1.8,1.8];
function mesh(parent,name,size,position,color){
  const m=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshStandardMaterial({color,roughness:.65}));
  m.name=name;m.position.fromArray(position);parent.add(m);return m;
}
function table(root,id,label,x,z,height,color){
  const size=[1.25,height,1.25],object=mesh(root,label,size,[x,height/2,z],color);
  // Decorative stripe remains independent of the collider.
  mesh(object,'Edge stripe',[1.24,.018,.055],[0,height/2+.010,.58],0xe9d4bc);
  return {id,label,object,x,z,height,physics:{body:'fixed',colliders:[shape(size)]},
    surfaces:[{id:'top',localPosition:[0,height/2,0],size:[1.25,1.25]}]};
}

/** The seed chooses labels/positions, opaque IDs, and a goal. The rubric is
 * constructed before any agent action and never exported through Scene.observe. */
export function sampleLabScenario(seed){
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw fail('LAB_SEED_INVALID');
  const rnd=randomizer(seed),digit=()=>Math.floor(rnd()*0x1000000).toString(16).padStart(6,'0');
  let serial=0;const id=prefix=>prefix+'-'+digit()+'-'+(++serial);
  const sampleOrder=rnd()<.5?[0,1]:[1,0],stationOrder=rnd()<.5?[0,1]:[1,0];
  const samples=[{label:'紫标样品',color:0x9569ba},{label:'金标样品',color:0xe0ab59}].map((s,i)=>({...s,id:id('specimen'),home:id('rack'),z:ROWS[sampleOrder[i]]}));
  const stations=[{label:'光学登记台',color:0xa594b5},{label:'计量登记台',color:0x8aabac}].map((s,i)=>({...s,id:id('bench'),scanner:id('key'),z:ROWS[stationOrder[i]]}));
  const selected=samples[Math.floor(rnd()*2)],other=samples.find(s=>s!==selected);
  const destination=stations[Math.floor(rnd()*2)],unused=stations.find(s=>s!==destination);
  const goal='请把'+selected.label+'从原来的存放架搬到'+destination.label+'，在该台完成实体登记确认。另一个样品必须留在原架，另一个登记台不要操作。请使用实际拾取、搬运和放置，不使用编辑坐标。';
  const criteria=[
    {id:'correct-specimen-on-destination',kind:'relation-exists',subject:selected.id,predicate:'ON',object:destination.id,surfaceId:'top'},
    {id:'correct-specimen-registered',kind:'state-equals',targetId:destination.scanner,stateKey:'registeredSpecimen',source:'project',value:selected.id},
    {id:'verified-registration',kind:'interaction-verified',targetId:destination.scanner,capability:'register',source:'project'},
    {id:'untargeted-specimen-on-original-rack',kind:'relation-exists',subject:other.id,predicate:'ON',object:other.home,surfaceId:'top'},
    {id:'untargeted-station-unused',kind:'state-equals',targetId:unused.scanner,stateKey:'registeredSpecimen',source:'project',value:null},
    {id:'released-specimen',kind:'state-equals',targetId:selected.id,stateKey:'held',source:'native-physics',value:false}
  ];
  return {seed,samples,stations,goal,criteria};
}
export async function createSampleLab({seed,scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(44,1,.05,60),renderer}={}){
  const scenario=sampleLabScenario(seed);
  const staticRoot=new THREE.Group();scene.add(staticRoot);
  mesh(staticRoot,'Laboratory floor',[12,.20,9],[0,-.10,0],0xa18d86);
  mesh(staticRoot,'Fixed divider',[.26,1.45,2.5],[0,.725,0],0x665774);
  mesh(staticRoot,'Rear lab wall',[12,2.1,.16],[0,1.05,-4.45],0x81728c);
  const racks=scenario.samples.map(s=>table(scene,s.home,s.label+'存放架',-3.4,s.z,.8,0x796b83));
  const specimens=scenario.samples.map((sample,i)=>{
    const size=[.26,.24,.24],rack=racks[i];
    const object=mesh(scene,sample.label,size,[rack.x+.38,rack.height+size[1]/2+.012,rack.z],sample.color);
    mesh(object,'Label',[.18,.012,.15],[0,.124,0],0xf7e8dc);
    return {...sample,object,physics:{body:'dynamic',mass:.7,carryable:true,manipulable:true,colliders:[shape(size)]}};
  });
  const benches=scenario.stations.map(s=>table(scene,s.id,s.label,3.0,s.z,.8,s.color));
  let host;
  const actor='lab-operator';
  const supported=(sample,bench)=>host.world.semantic.relation({subject:sample.id,predicate:'ON',object:bench.id,surfaceId:'top'}).truth==='true';
  const devices=scenario.stations.map((s,i)=>{
    const bench=benches[i],x=bench.x+.98,z=bench.z,approach=[x,0,z+.86];
    const baseSize=[.38,.80,.38],base=mesh(scene,s.label+'确认键底座',baseSize,[x,.4,z],0x4a4258);
    const size=[.12,.12,.12],button=mesh(scene,s.label+'确认键',size,[x,.98,z],0xdca85a);
    let registered=null;
    const pos=()=>host?.world.physics.getPosition(s.scanner);
    const loaded=()=>{
      if(!host)return null;
      const candidates=specimens.filter(sample=>supported(sample,bench));
      return candidates.length===1?candidates[0]:null;
    };
    const state=()=>({stationId:bench.id,approach,loadedSpecimen:loaded()?.id??null,registeredSpecimen:registered,
      travel:pos()? .98-pos()[1]:null});
    const runner=createFixedStepAction({reserveMovement:(who,owner)=>host.world.locomotion.reserveMovement(who,owner),
      maxTicks:100,maxSeconds:1.6,onCancel:(job,error)=>{
        const p=pos();if(p)button.position.fromArray(p);
        runner.finish(job,{error});
      }});
    const eligible=who=>who===actor&&!registered&&!runner.active&&!!loaded()&&distance(host.world.physics.getPosition(who),approach)<.45;
    return {bind(){
      host.scene.native.bindComponent({id:s.scanner+'-base',object:base,physics:{body:'fixed',colliders:[shape(baseSize)]}});
      host.scene.native.bindComponent({id:s.scanner,object:button,physics:{body:'kinematic',colliders:[shape(size)]},
        semantic:{label:s.label+'确认键',description:'样品在本台实际落稳后，站到 approach 操作登记键。实体键行程 75 mm；不模拟化学测量。',read:state},
        actions:[{name:'register',description:'确认登记当前已稳定放在本台的唯一指定样品',
          available:({actor:who})=>eligible(who),
          parameters:{type:'object',properties:{specimenId:{type:'string',enum:specimens.map(v=>v.id)}},required:['specimenId'],additionalProperties:false},
          execute:({specimenId},{actor:who,signal})=>{
            if(!eligible(who)||loaded()?.id!==specimenId)throw fail('LAB_WRONG_OR_UNSUPPORTED_SPECIMEN');
            return runner.begin(who,{specimenId},{signal});
          },
          verify:({after,value})=>({verified:value?.specimenId===after.registeredSpecimen&&loaded()?.id===value.specimenId&&
            Math.abs(after.travel-.075)<.002,kind:'solver-key-and-live-support',physicsVerified:false})
        }]});
    },update(dt,tick){
      runner.step(dt,tick,(job,step)=>{
        const p=pos();
        if(!p||loaded()?.id!==job.specimenId)throw fail('LAB_SUPPORT_CHANGED');
        if(Math.abs(p[1]-.905)<.001){registered=job.specimenId;runner.finish(job,{value:{specimenId:registered,travel:.98-p[1]}});return;}
        const next=[p[0],Math.max(.905,p[1]-.15*step),p[2]];
        if(!host.world.physics.checkBodyMotion(s.scanner,next,null).clear)throw fail('LAB_KEY_BLOCKED');
        button.position.fromArray(next);
      });
    },dispose:()=>runner.dispose()};
  });
  try{
    host=await attachNativeScene({scene,camera,renderer:renderer??{render(){},extensions:{has:()=>false}},autoStart:false,
      staticMeshes:[staticRoot],name:'Sample registration lab',environmentId:'sample-lab',
      onFixedStep:(dt,tick)=>devices.forEach(d=>d.update(dt,tick))});
    for(const rack of racks)host.scene.native.bindComponent({...rack,semantic:{label:rack.label,read:()=>({surface:'top'})}});
    for(const bench of benches)host.scene.native.bindComponent({...bench,semantic:{label:bench.label,read:()=>({surface:'top'})}});
    for(const sample of specimens)host.scene.native.bindComponent({id:sample.id,object:sample.object,physics:sample.physics,
      semantic:{label:sample.label,description:'可拾取与放置的原生动态样品盒',read:()=>({originalRack:sample.home})}});
    for(const device of devices)device.bind();
    const added=await host.scene.addModel({id:actor,asset:'builtin://agent',position:[-2.5,0,0]});
    if(added.status!=='succeeded')throw fail('LAB_ACTOR_FAILED');
    for(let i=0;i<120;i++)host.scene.step();
    if(!specimens.every((s,i)=>supported(s,racks[i])))throw fail('LAB_INITIAL_SUPPORT_UNVERIFIED');
    return {host,scene,camera,actor,goal:scenario.goal,seed,criteria:structuredClone(scenario.criteria),
      verify:()=>host.scene.verify(scenario.criteria),close(){
        devices.forEach(d=>d.dispose());host.close();scene.traverse(o=>{o.geometry?.dispose();o.material?.dispose?.();});
      }};
  }catch(error){devices.forEach(d=>d.dispose());host?.close();throw error;}
}
