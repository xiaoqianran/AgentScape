import {managedHostWorld} from './ManagedHostBindings.js';

const limit=16;
const key=/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/;
const nonnegativeInteger=value=>Number.isSafeInteger(value)&&value>=0;

// The trusted local host chooses exact live targets and a synchronous read-only
// sampler. Neither this callback nor the goal report is a WorldOperation or a
// substitute for the individual operation receipts. 'satisfied' describes
// absolute ranges; 'verified' additionally requires a new tick and any deltas.
export function beginSceneGoal({scene,targets,checks,sample}) {
  if(Array.isArray(targets))targets=Array.from(targets);
  if(!Array.isArray(targets)||targets.length<1||targets.length>limit||
      targets.some(id=>typeof id!=='string'||!id.trim()||id.length>256)||
      new Set(targets).size!==targets.length||typeof sample!=='function')
    throw new TypeError('SCENE_GOAL_TARGETS_INVALID');
  if(!Array.isArray(checks)||checks.length<1||checks.length>limit)
    throw new TypeError('SCENE_GOAL_CHECKS_INVALID');
  checks=Array.from(checks,check=>{
    const {id,metric,min,max,deltaMin}=check??{};
    if(typeof id!=='string'||!key.test(id)||typeof metric!=='string'||!key.test(metric)||
        (min===undefined&&max===undefined&&deltaMin===undefined)||
        (min!==undefined&&!Number.isFinite(min))||(max!==undefined&&!Number.isFinite(max))||
        min>max||(deltaMin!==undefined&&(!Number.isFinite(deltaMin)||deltaMin<=0)))
      throw new TypeError('SCENE_GOAL_CHECK_INVALID');
    return {id,metric,min,max,deltaMin};
  });
  if(new Set(checks.map(check=>check.id)).size!==checks.length)
    throw new TypeError('SCENE_GOAL_DUPLICATE_CHECK');
  const metrics=new Set(checks.map(check=>check.metric));
  const achievedRange=(value,{min,max})=>(min===undefined||value>=min)&&(max===undefined||value<=max);

  const world=managedHostWorld(scene);
  const ids=new Set(targets);
  const stops=[];
  let invalidation=null;
  const invalidate=(reason='SCENE_GOAL_BINDING_CHANGED')=>{
    invalidation??=reason;
    for(const stop of stops.splice(0))stop();
  };
  const bound=Array.from(ids,id=>{
    const record=world.store.has(id)?world.store.get(id):null, entry=world.physics.entries.get(id);
    return {id,record,entry,body:entry?.body};
  });
  const matches=()=>managedHostWorld(scene)===world&&bound.every(({id,record,entry,body})=>
    record&&record.active!==false&&world.store.has(id)&&world.store.get(id)===record&&
    world.physics.entries.get(id)===entry&&entry?.body===body);
  const position=()=>({revision:scene.getRevision(),tick:world.simulation.tick});

  function snapshot() {
    if(invalidation)return {reason:invalidation};
    try{
      if(!matches()){invalidate();return {reason:invalidation};}
      if(scene.getLifecycleState()!=='ready')return {reason:'SCENE_GOAL_SCENE_BUSY'};
      const stamp=position(), raw=sample();
      if(raw instanceof Promise){
        // Reject an accidental async sampler without leaking its rejection.
        raw.catch(()=>{});return {reason:'SCENE_GOAL_SAMPLE_UNAVAILABLE'};
      }
      if(!raw||typeof raw!=='object'||(Object.getPrototypeOf(raw)!==Object.prototype&&Object.getPrototypeOf(raw)!==null))
        return {reason:'SCENE_GOAL_SAMPLE_UNAVAILABLE'};
      const values=Object.create(null);
      for(const metric of metrics){
        const value=Object.getOwnPropertyDescriptor(raw,metric)?.value;
        if(!Number.isFinite(value))return {reason:'SCENE_GOAL_SAMPLE_UNAVAILABLE'};
        values[metric]=value;
      }
      if(invalidation||!matches()){invalidate();return {reason:invalidation};}
      const final=position();
      if(!nonnegativeInteger(stamp.revision)||!nonnegativeInteger(stamp.tick)||
          stamp.revision!==final.revision||stamp.tick!==final.tick||scene.getLifecycleState()!=='ready')
        return {reason:'SCENE_GOAL_UNSTABLE_SAMPLE'};
      return {value:Object.freeze({...stamp,values:Object.freeze(values)})};
    }catch{return {reason:invalidation??'SCENE_GOAL_SAMPLE_UNAVAILABLE'};}
  }

  stops.push(world.store.observe(id=>{if(ids.has(id))invalidate();}));
  stops.push(world.events.on('object.activation',({id})=>{if(ids.has(id))invalidate();}));
  for(const event of ['scene.restored','simulation.reset','simulation.restored','environment.replaced','world.disposing'])
    stops.push(world.events.on(event,()=>invalidate()));
  const {value:baseline=null,reason:baselineReason}=snapshot();
  if(!baseline)invalidate(baselineReason);
  const initiallySatisfied=baseline?checks.every(check=>
    check.deltaMin===undefined&&achievedRange(baseline.values[check.metric],check)):null;

  return Object.freeze({
    verify(){
      const {value:final,reason}=snapshot();
      if(!baseline||!final||final.tick<baseline.tick||final.revision<baseline.revision)
        return {status:'unavailable',verified:false,initiallySatisfied,satisfied:null,baseline,final:final??null,
          checks:[],reason:reason??'SCENE_GOAL_CLOCK_REWOUND'};
      const results=checks.map(check=>{
        const {id,metric,deltaMin}=check, value=final.values[metric];
        const delta=value-baseline.values[metric], satisfied=achievedRange(value,check);
        return {id,metric,value,delta:Number.isFinite(delta)?delta:null,satisfied,
          verified:satisfied&&(deltaMin===undefined||(Number.isFinite(delta)&&delta>=deltaMin))};
      });
      const satisfied=results.every(result=>result.satisfied);
      const complete=results.every(result=>result.verified);
      const verified=!initiallySatisfied&&complete&&final.tick>baseline.tick;
      const status=verified?'achieved':initiallySatisfied&&complete?'already-satisfied':'incomplete';
      return {status,verified,initiallySatisfied,satisfied,baseline,final,checks:results,
        ...(status==='incomplete'&&complete?{reason:'SCENE_GOAL_NO_STEP'}:{})};
    },
    dispose:()=>invalidate('SCENE_GOAL_DISPOSED')
  });
}
