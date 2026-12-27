import {describe,it,expect,vi} from 'vitest';
import * as THREE from 'three';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {SpatialSystem} from '../../modules/world/runtime/systems/SpatialSystem.js';
import {EntityCapabilityRegistry} from '../../modules/world/runtime/EntityCapabilityRegistry.js';
import {WorldPerception} from '../../modules/world/runtime/WorldPerception.js';

function fixture(){
  const store=new ObjectStore(),entities=new EntityCapabilityRegistry(),positions=new Map(),blocked=new Set();
  const add=(id,type,position,actions=[])=>{
    const object=new THREE.Mesh(new THREE.BoxGeometry(.7,type==='agent'?1.7:1,.7),new THREE.MeshBasicMaterial());
    object.position.fromArray(position);const manifest={id:type,type,label:id,actions,
      ...(type==='agent'?{physics:{colliders:[{shape:'capsule',radius:.32,halfHeight:.53,translation:[0,.85,0]}]}}:{})};
    store.add(id,{id,assetId:type,manifest,object,active:true,state:{}});
    positions.set(id,[...position]);entities.register({id,object,assetId:type,manifest,capabilities:[...(type==='agent'?['agent']:[]),'semantic']});
    return object;
  };
  add('agent_a','agent',[0,0,0]);add('visible','cup',[0,.5,-4],['pickup']);
  add('occluded','cabinet',[0,.5,-3],['open']);add('behind','cup',[0,.5,4]);add('side','cup',[5,.5,0]);add('far','cup',[0,.5,-20]);
  const spatial=new SpatialSystem({store,entities,physics:null});
  const physics={getPosition:id=>positions.get(id)||null,getRotation:()=>[0,0,0,1],
    raycast:vi.fn((origin,target)=>{
      if(target[2]<-2.8&&target[2]>-3.2)return {id:'wall',environment:false,distance:2};
      return null;
    })};
  const runtime={store,entities,spatial,physics};
  return {runtime,store,entities,positions,blocked,physics,perception:new WorldPerception(runtime)};
}
describe('embodied local perception',()=>{
  it('filters by range, horizontal/vertical field of view and self, then returns stable nearest-first visible evidence',()=>{
    const f=fixture(),result=f.perception.observe('agent_a',{radius:10,horizontalFov:120,verticalFov:90});
    expect(result).toMatchObject({status:'observed',actorId:'agent_a',candidateCount:2,visibleCount:1,occludedCount:1});
    expect(result.observations.map(x=>x.id)).toEqual(['visible']);
    expect(result.observations[0]).toMatchObject({type:'cup',visibility:'visible',actions:['pickup']});
    expect(result.raycastCount).toBeGreaterThan(0);
  });
  it('reports the physical occluder only when explicitly requested',()=>{
    const f=fixture(),result=f.perception.observe('agent_a',{includeOccluded:true});
    expect(result.observations.map(x=>x.id)).toEqual(['occluded','visible']);
    expect(result.observations[0]).toMatchObject({visibility:'occluded',occluder:{id:'wall',environment:false}});
    expect(f.perception.canSee('agent_a','occluded')).toMatchObject({visible:false,occluder:{id:'wall'}});
    expect(f.perception.canSee('agent_a','behind')).toMatchObject({visible:false,reason:'OUT_OF_FOV'});
  });
  it('rejects non-agent observers and invalid budgets before any raycast',()=>{
    const f=fixture();
    expect(f.perception.observe('visible')).toMatchObject({status:'actor-not-agent'});
    expect(f.perception.observe('missing')).toMatchObject({status:'actor-not-found'});
    expect(()=>f.perception.observe('agent_a',{radius:51})).toThrow('PERCEPTION_OPTIONS_INVALID');
    expect(()=>f.perception.observe('agent_a',{horizontalFov:0})).toThrow('PERCEPTION_OPTIONS_INVALID');
    expect(()=>f.perception.observe('agent_a',{maxResults:129})).toThrow('PERCEPTION_OPTIONS_INVALID');
    expect(f.physics.raycast).not.toHaveBeenCalled();
  });
});

it('checks an explicit target beyond the observation list cap without scanning unrelated bounds',()=>{
  const f=fixture();
  f.physics.raycast.mockReturnValue(null);
  for(let i=0;i<260;i++){
    const id='near_'+i, object=new THREE.Mesh(new THREE.BoxGeometry(.1,.1,.1));
    object.position.set(0,1.6,-2);
    f.store.add(id,{id,object,active:true,state:{},manifest:{type:'prop'}});
  }
  const observed=f.perception.observe('agent_a',{maxResults:1});
  expect(observed.truncated).toBe(true);
  expect(observed.observations.some(item=>item.id==='visible')).toBe(false);
  const bounds=vi.spyOn(f.runtime.spatial,'getBounds');
  expect(f.perception.canSee('agent_a','visible',{maxResults:1})).toMatchObject({visible:true,reason:'VISIBLE'});
  expect(bounds).toHaveBeenCalledTimes(2);
  expect(f.perception.canSee('agent_a','far')).toMatchObject({visible:false,reason:'OUT_OF_RANGE'});
  expect(f.perception.canSee('agent_a','missing')).toMatchObject({visible:false,visibility:'unknown',reason:'TARGET_NOT_FOUND'});
});
it('does not confuse missing scene-query support with a clear physical ray',()=>{
  const f=fixture();
  f.physics.backend={hasCapability:()=>false};
  expect(f.perception.observe('agent_a')).toMatchObject({status:'physics-query-unavailable'});
  expect(f.perception.canSee('agent_a','visible')).toMatchObject({visible:false,visibility:'unknown',reason:'physics-query-unavailable'});
  expect(f.physics.raycast).not.toHaveBeenCalled();
});

it('shares exactly one spatial snapshot across a bounded batch with identical individual results',()=>{
  const f=fixture();
  const object=new THREE.Mesh(new THREE.BoxGeometry(.7,1.7,.7));
  object.position.set(2,0,0);
  f.positions.set('agent_b',[2,0,0]);
  f.store.add('agent_b',{id:'agent_b',object,active:true,state:{},manifest:{type:'agent',actions:[]}});
  for(let i=0;i<130;i++){
    const id='remote_'+i,object=new THREE.Mesh(new THREE.BoxGeometry(.1,.1,.1));
    object.position.set(i+25,.5,-2);
    f.store.add(id,{id,object,active:true,state:{},manifest:{type:'prop'}});
  }
  const options={radius:10,includeOccluded:true};
  const expected=['agent_a','agent_b'].map(id=>f.perception.observe(id,options));
  const capture=vi.spyOn(f.runtime.spatial,'snapshot');
  const batch=f.perception.observeMany(['agent_a','agent_b'],options);
  expect(batch.observations).toEqual(expected);
  expect(capture).toHaveBeenCalledOnce();
  expect(f.perception.observeMany(['agent_b','missing'],options).observations[1]).toMatchObject({status:'actor-not-found'});
  expect(()=>f.perception.observeMany(['agent_a','agent_a'])).toThrow('PERCEPTION_BATCH_INVALID');
  expect(()=>f.perception.observeMany(Array.from({length:17},(_,i)=>'a'+i))).toThrow('PERCEPTION_BATCH_INVALID');
  expect(()=>f.perception.observeMany(Array.from({length:5},(_,i)=>'a'+i),{maxResults:128})).toThrow('PERCEPTION_BATCH_INVALID');
  f.store.get('visible').object.position.z=-30;
  expect(f.perception.observeMany(['agent_a'],options).observations[0].observations.map(x=>x.id)).not.toContain('visible');
});

it('does not turn invalid eye geometry into a clear line of sight',()=>{
  const f=fixture();
  f.physics.getRotation=()=>[0,0,0,0];
  expect(f.perception.canSee('agent_a','visible')).toMatchObject({visible:false,visibility:'unknown'});
  f.physics.getRotation=()=>[0,0,0,1];
  f.store.get('agent_a').physicsScale=NaN;
  expect(f.perception.observe('agent_a')).toMatchObject({status:'actor-pose-unavailable'});
  expect(f.perception.observeMany(['agent_a']).observations[0]).toMatchObject({status:'actor-pose-unavailable'});
  expect(f.perception.canSee('agent_a','visible')).toMatchObject({visible:false,visibility:'unknown'});
  expect(f.physics.raycast).not.toHaveBeenCalled();
});

it('does not treat an aim sample at the observer eye as a clear ray',()=>{
  const f=fixture();
  const record=f.store.get('visible');
  record.object.position.set(0,1.916,0);
  f.physics.raycast.mockImplementation((origin,aim)=>Math.hypot(...aim.map((value,i)=>value-origin[i]))<1e-8?null:{id:'wall',distance:.1});
  const result=f.perception.canSee('agent_a','visible',{verticalFov:180});
  expect(result).toMatchObject({visible:false,visibility:'occluded',reason:'OCCLUDED'});
});

it('actor view leaks neither hidden identities nor hidden counts and does not seed memory from diagnostics',()=>{
  const f=fixture();
  f.perception.observe('agent_a',{includeOccluded:true});
  const r=f.perception.observe('agent_a',{view:'actor'});
  expect(r).toMatchObject({view:'actor',observations:[{id:'visible',actionHints:[{name:'pickup',source:'asset'}]}],lastSeen:[]});
  for(const key of ['candidateCount','checkedCount','raycastCount','occludedCount','truncated'])expect(r).not.toHaveProperty(key);
  for(const id of ['occluded','behind','far','wall'])expect(JSON.stringify(r)).not.toContain(id);
  for(const options of [{includeOccluded:true},{horizontalFov:360},{verticalFov:180},{radius:13}])
    expect(()=>f.perception.observe('agent_a',{view:'actor',...options})).toThrow('PERCEPTION_ACTOR_OPTIONS_INVALID');
});

it('memory is actor-local, bounded historical evidence, not an oracle about unseen movement or deletion',()=>{
  const f=fixture();
  f.runtime.simulation={tick:10};
  const first=f.perception.observe('agent_a',{view:'actor'});
  const old=first.observations[0].position;
  f.store.get('visible').object.position.set(0,.5,5);
  f.runtime.simulation.tick=23;
  const second=f.perception.observe('agent_a',{view:'actor'});
  expect(second.observations).toHaveLength(0);
  expect(second.lastSeen).toEqual([{id:'visible',label:'visible',type:'cup',lastSeenPosition:old,lastSeenTick:10,ageTicks:13,locationStatus:'unconfirmed'}]);
  second.lastSeen[0].lastSeenPosition[0]=999;
  f.store.delete('visible');
  const third=f.perception.observe('agent_a',{view:'actor'});
  expect(third.lastSeen[0].lastSeenPosition).toEqual(old);
  const original=f.store.get('agent_a');
  f.store.delete('agent_a');
  f.store.add('agent_a',{...original});
  expect(f.perception.observe('agent_a',{view:'actor'}).lastSeen).toEqual([]);
});

it('actor memories refresh on re-observation and are capped at 64 records',()=>{
  const f=fixture();
  f.physics.raycast.mockReturnValue(null);
  f.runtime.simulation={tick:1};
  for(let i=0;i<80;i++){
    const object=new THREE.Mesh(new THREE.BoxGeometry(.1,.1,.1));
    object.position.set((i%8)*.1,1.6,-2-Math.floor(i/8)*.2);
    f.store.add('marker_'+i,{id:'marker_'+i,object,active:true,state:{},manifest:{type:'prop'}});
  }
  expect(f.perception.observe('agent_a',{view:'actor',maxResults:128}).observations.length).toBeGreaterThan(64);
  f.physics.getRotation=()=>[0,1,0,0];
  f.runtime.simulation.tick=8;
  const old=f.perception.observe('agent_a',{view:'actor',maxResults:128});
  expect(old.lastSeen).toHaveLength(63);
  f.physics.getRotation=()=>[0,0,0,1];
  f.store.get('visible').object.position.set(.5,.5,-4);
  f.runtime.simulation.tick=9;
  const again=f.perception.observe('agent_a',{view:'actor',maxResults:128});
  expect(again.observations.find(x=>x.id==='visible').position[0]).toBe(.5);
  expect(again.lastSeen.some(x=>x.id==='visible')).toBe(false);
});

it('own inventory invalidates the remembered location without reading another actor or the hidden world',()=>{
  const f=fixture();
  let carrying=null;
  f.runtime.interactions={heldByAgent:id=>id==='agent_a'?carrying:null};
  f.perception.observe('agent_a',{view:'actor'});
  f.store.get('visible').object.position.z=5;
  expect(f.perception.observe('agent_a',{view:'actor'}).lastSeen.some(v=>v.id==='visible')).toBe(true);
  carrying='visible';
  const held=f.perception.observe('agent_a',{view:'actor'});
  expect(held.heldObject).toBe('visible');
  expect(held.lastSeen.some(v=>v.id==='visible')).toBe(false);
  carrying=null;
  expect(f.perception.observe('agent_a',{view:'actor'}).lastSeen.some(v=>v.id==='visible')).toBe(false);
});

it('two actors do not share memory, and a restored simulation starts a new perception history',()=>{
  const f=fixture(),listeners=new Map();
  f.runtime.events={on:(type,handler)=>listeners.set(type,handler)};
  f.perception=new WorldPerception(f.runtime);
  const object=new THREE.Mesh(new THREE.BoxGeometry(.7,1.7,.7));
  object.position.set(0,0,10);
  f.store.add('agent_b',{id:'agent_b',object,active:true,state:{},manifest:{type:'agent'}});
  f.positions.set('agent_b',[0,0,10]);
  f.runtime.simulation={tick:5};
  f.perception.observe('agent_a',{view:'actor'});
  f.store.get('visible').object.position.z=5;
  f.runtime.simulation.tick=8;
  const batch=f.perception.observeMany(['agent_a','agent_b'],{view:'actor'});
  expect(batch.observations[0].lastSeen.some(x=>x.id==='visible')).toBe(true);
  expect(batch.observations[1].lastSeen).toEqual([]);
  listeners.get('simulation.restored')();
  expect(f.perception.observe('agent_a',{view:'actor'}).lastSeen).toEqual([]);
});

it('absence caused by the observation budget is not evidence of movement',()=>{
  const f=fixture();
  f.physics.raycast.mockReturnValue(null);
  f.runtime.simulation={tick:5};
  const before=f.perception.observe('agent_a',{view:'actor',maxResults:2});
  expect(before.observations.map(x=>x.id)).toEqual(['occluded','visible']);
  const lastPosition=before.observations[1].position;
  f.runtime.simulation.tick=15;
  const limited=f.perception.observe('agent_a',{view:'actor',maxResults:1});
  expect(limited.observations.map(x=>x.id)).toEqual(['occluded']);
  expect(limited.lastSeen.find(x=>x.id==='visible')).toMatchObject({locationStatus:'unconfirmed',ageTicks:10,lastSeenPosition:lastPosition});
  const restored=f.perception.observe('agent_a',{view:'actor',maxResults:2});
  expect(restored.observations.find(x=>x.id==='visible').position).toEqual(lastPosition);
  expect(restored.lastSeen.some(x=>x.id==='visible')).toBe(false);
});

it('checks a single live actor target without enumerating the world or native registry',()=>{
  const f=fixture(),options={view:'actor'},scene=new THREE.Scene();
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(1,1,1));
  mesh.position.set(0,1,-4);scene.add(mesh);
  f.entities.register({id:'native',object:mesh,source:'native',capabilities:['physics'],phase:'active',metadata:{label:'part',hostSceneUuid:scene.uuid}});
  f.physics.entries=new Map([['native',{root:mesh}]]);
  const snapshot=vi.spyOn(f.runtime.spatial,'snapshot'),listed=vi.spyOn(f.entities,'list');
  const check=id=>f.perception.canSee('agent_a',id,options);
  expect(check('visible')).toMatchObject({visible:true});
  expect(check('native')).toMatchObject({visible:true,position:[0,1,-4]});
  mesh.position.z=-3;
  expect(check('native')).toMatchObject({visible:false,reason:'OCCLUDED',occluder:{id:'wall'}});
  mesh.position.z=4;
  expect(check('native')).toMatchObject({visible:false,reason:'OUT_OF_FOV'});
  f.entities.setPhase('native','inactive');
  expect(check('native')).toMatchObject({visible:false,reason:'TARGET_NOT_FOUND'});
  f.entities.setPhase('native','active');scene.remove(mesh);
  expect(check('native')).toMatchObject({visible:false,reason:'TARGET_NOT_FOUND'});
  expect(snapshot).not.toHaveBeenCalled();expect(listed).not.toHaveBeenCalled();
});

it('limits ambient and touch evidence to public conditions and the held object',()=>{
  const {runtime,perception}=fixture();
  runtime.timeline={environment:{weather:'rain',daylight:.8,temperatureC:18,cloudSeed:123}};
  runtime.thermal={readState:vi.fn(()=>({temperatureK:310.15,internalEnergyJ:900}))};
  const observe=()=>perception.observe('agent_a',{view:'actor'});
  expect(observe().touch).toBeUndefined();
  expect(runtime.thermal.readState).not.toHaveBeenCalled();
  runtime.interactions={heldByAgent:()=> 'visible'};
  const report=observe();
  expect(report.ambient).toEqual({weather:'rain',daylight:.8,temperatureC:18});
  expect(report.touch).toEqual({heldTemperatureC:37});
  expect(runtime.thermal.readState).toHaveBeenCalledWith('visible');
});
