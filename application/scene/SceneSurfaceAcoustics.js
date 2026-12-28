import {z} from 'zod';
import {managedHostWorld} from './ManagedHostBindings.js';
import {resolveObjectInteractionPoint,readTransform} from '../../modules/world/runtime/ObjectTransform.js';
import {surfaceExposureSchema,readSurfaceExposureEvidence} from './SceneExposure.js';
import {attachSurfaceConditions} from '../../modules/world/runtime/systems/SurfaceConditions.js';
import {attachContactAcoustics} from '../../modules/world/runtime/systems/ContactAcoustics.js';

const fail=code=>{throw Object.assign(new Error(code),{code});};
const id=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
const assetId=z.string().min(1).max(256);
const unit=z.number().min(0).max(1);
const material=z.enum(['metal','glass','stone','wood','plastic','rubber','fabric','unknown']);
const surface=z.object({id,exposure:surfaceExposureSchema,material:material.default('unknown'),wetness:unit.default(0)}).strict();
const source=z.object({id,material:material.optional(),rollingRadius:z.number().min(0).max(10).default(0)}).strict();
const unique=list=>new Set(list.map(row=>row.id)).size===list.length;
const ordered=list=>list.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
const surfaceList=schema=>z.array(schema).max(32).refine(unique);
const sourceList=schema=>z.array(schema).max(16).refine(unique);
const configSchema=z.object({surfaces:surfaceList(surface),sources:sourceList(source).default([])}).strict();
const stateSchema=z.object({schema:z.literal('agentscape.surface-acoustics'),schemaVersion:z.literal(1),
  surfaces:surfaceList(surface.extend({assetId,material,wetness:unit})),
  sources:sourceList(source.extend({assetId,material,rollingRadius:z.number().min(0).max(10)}))
}).strict();
const descriptor=state=>JSON.stringify({
  surfaces:state.surfaces.map(({wetness,...row})=>row),sources:state.sources
});
function parseState(input){
  const value=stateSchema.parse(input);
  ordered(value.surfaces);ordered(value.sources);
  const surfaces=new Map(value.surfaces.map(row=>[row.id,row]));
  if(value.sources.some(row=>surfaces.has(row.id)&&(surfaces.get(row.id).assetId!==row.assetId||surfaces.get(row.id).material!==row.material)))
    fail('SURFACE_ACOUSTICS_CONFIG_MISMATCH');
  return value;
}
export const surfaceAcousticsStateCodec=Object.freeze({id:'agentscape.surface-acoustics',version:1,parse:parseState});

// One opt-in host composition per managed world. No new world/entity registry.
const mounted=new WeakMap();
// Internal trusted observation used by resident conditions. Resolve the actual
// currently mounted world, never a caller-supplied sensor or saved value.
export function readSceneSurfaceWetness(scene,id){
  try{return mounted.get(managedHostWorld(scene))?.read(id)??null;}catch{return null;}
}
// Explicit near-field line-of-sight moisture reading (not tactile physics or
// global state). ACL and recipe grants are checked by the trusted Life caller.
export function observeSceneSurfaceWetness(scene,actor,id){
  try{return mounted.get(managedHostWorld(scene))?.observe(actor,id)??null;}catch{return null;}
}
export function mountSceneSurfaceAcoustics(scene,{surfaces,sources,snapshot,onSound}={}){
  const world=managedHostWorld(scene);
  world.assertWritable();
  if(mounted.has(world))fail('SURFACE_ACOUSTICS_ALREADY_MOUNTED');
  if(onSound!==undefined&&typeof onSound!=='function')fail('SURFACE_ACOUSTICS_INVALID_CALLBACK');
  const config=configSchema.parse({surfaces,sources});
  if(!config.surfaces.length&&!config.sources.length)fail('SURFACE_ACOUSTICS_EMPTY');
  const physics=world.physics;
  const supports=cap=>Boolean(physics.world&&physics.backend.hasCapability(cap));
  if(config.sources.length&&(!supports('collision')||!supports('scene-query')))fail('SURFACE_ACOUSTICS_CONTACT_UNAVAILABLE');
  if(config.surfaces.some(row=>row.exposure.type==='vertical-probe')&&!supports('scene-query'))fail('SURFACE_ACOUSTICS_QUERY_UNAVAILABLE');

  // Capture actual record incarnations; same ID and asset after deletion never
  // regain old state or sound authority. Serialized IDs/asset refs are only config.
  const records=new Map(),retired=new Set(),materials=new Map();
  for(const row of [...config.surfaces,...config.sources]){
    const record=world.store.has(row.id)?world.store.get(row.id):null;
    if(!record||record.active===false||!physics.getPosition(row.id))fail('SURFACE_ACOUSTICS_TARGET_UNAVAILABLE');
    records.set(row.id,record);
    if(row.material!==undefined){
      if(materials.has(row.id)&&materials.get(row.id)!==row.material)fail('SURFACE_ACOUSTICS_CONFIG_MISMATCH');
      materials.set(row.id,row.material);
    }
  }
  const state=parseState({schema:'agentscape.surface-acoustics',schemaVersion:1,
    surfaces:config.surfaces.map(row=>({...row,assetId:records.get(row.id).assetId})),
    sources:config.sources.map(row=>({...row,material:materials.get(row.id)??'unknown',assetId:records.get(row.id).assetId}))
  });
  if(snapshot!==undefined){
    const saved=parseState(snapshot);
    if(descriptor(saved)!==descriptor(state))fail('SURFACE_ACOUSTICS_CONFIG_MISMATCH');
    state.surfaces=saved.surfaces;
  }
  let closed=false,conditions,contacts;
  const stops=[];
  const exact=key=>!closed&&!retired.has(key)&&world.store.has(key)&&world.store.get(key)===records.get(key);
  const active=key=>exact(key)&&records.get(key).active!==false&&Boolean(physics.getPosition(key));
  const keyOf=endpoint=>endpoint.objectId;
  const surfaceById=new Map(state.surfaces.map(row=>[row.id,row]));
  const sourceById=new Map(state.sources.map(row=>[row.id,row]));
  const readExposureEvidence=key=>{
    if(!active(key))return null;
    const rule=surfaceById.get(key)?.exposure;
    if(!rule)return null;
    return readSurfaceExposureEvidence(records.get(key),physics,key,rule);
  };
  const readExposure=key=>readExposureEvidence(key)?.exposed??null;
  function check(){if(closed||world.disposed||scene.getLifecycleState()==='closed')fail('SURFACE_ACOUSTICS_CLOSED');}
  function dispose(){
    if(closed)return;
    closed=true;contacts?.dispose();conditions?.dispose();for(const stop of stops)stop();mounted.delete(world);
  }
  mounted.set(world,null);
  try{
    conditions=attachSurfaceConditions(world,state.surfaces,{isActive:active,exposureOf:readExposure,exposureEvidenceOf:readExposureEvidence});
    if(state.sources.length)contacts=attachContactAcoustics(world,{
      sources:state.sources.map(({id})=>({id})),sourceActive:active,
      observedSourceOf:endpoint=>active(keyOf(endpoint))?records.get(keyOf(endpoint)):null,
      materialOf:endpoint=>active(keyOf(endpoint))?materials.get(keyOf(endpoint))??'unknown':'unknown',
      rollingRadiusOf:endpoint=>{
        const key=keyOf(endpoint);
        return active(key)?(sourceById.get(key)?.rollingRadius??0)*readTransform(records.get(key)).scale[0]:0;
      },
      wetnessOf:conditions.wetnessOf,onSound
    });
    stops.push(world.store.observe((key,next)=>{
      if(records.has(key)&&next!==records.get(key))retired.add(key);
      // Even an unbound object may be a contact target. Forget only pairs and
      // cues that ended at this entity, never independent ongoing contacts.
      if(!next)contacts?.forgetObject(key);
    }));
    stops.push(world.events.on('object.activation',({id:key,active:enabled})=>{
      if(!enabled)contacts?.forgetObject(key);
    }));
    for(const event of ['scene.restored','simulation.reset','simulation.restored','environment.replaced','world.disposing'])
      stops.push(world.events.on(event,dispose));
  }catch(error){dispose();throw error;}
  // Missing, inactive, retired or currently unsampleable surfaces cannot
  // satisfy an availability condition, even when their old stored wetness is zero.
  const read=key=>{
    check();if(!surfaceById.has(key)||!active(key)||typeof readExposure(key)!=='boolean')return null;
    const value=conditions.wetnessOf({objectId:key});
    return Number.isFinite(value)&&value>=0&&value<=1?value:null;
  };
  mounted.set(world,{read,observe(actor,key){
    check();
    if(!active(key))return null;
    const rule=surfaceById.get(key)?.exposure;
    if(rule?.type!=='vertical-probe')return null;
    const report=scene.observeAgents({actorIds:[actor],view:'actor'}).observations?.[0];
    if(report?.actorId!==actor||report.view!=='actor'||report.status!=='observed'||
       !report.observations?.some(o=>o.id===key&&o.visibility==='visible'))return null;
    const sample=resolveObjectInteractionPoint(records.get(key),physics,key,{position:rule.localPosition,forward:[0,1,0]});
    const eye=report.eye,point=sample?.position;
    if(!eye||!point||!supports('scene-query'))return null;
    const distance=Math.hypot(...point.map((n,i)=>n-eye[i]));
    if(!Number.isFinite(distance)||distance<.01||distance>1.5)return null;
    const hit=physics.raycast(eye,point,{excludeId:actor});
    if(hit&&hit.id!==key)return null;
    const wetness=read(key);
    return wetness===null?null:{wetness,tick:report.tick};
  }});
  const moisture=()=>new Map(conditions.snapshot().map(row=>[row.id,row.wetness]));
  return Object.freeze({
    read(){
      check();const wetness=moisture();
      const status=key=>!exact(key)?'retired':active(key)?'active':'inactive';
      return {surfaces:state.surfaces.map(row=>({id:row.id,status:status(row.id),wetness:exact(row.id)?wetness.get(row.id):null,exposed:readExposure(row.id)})),
        sources:state.sources.map(row=>({id:row.id,status:status(row.id)}))};
    },
    snapshot(){
      check();const wetness=moisture();
      return parseState({...state,
        surfaces:state.surfaces.filter(row=>exact(row.id)).map(row=>({...row,wetness:wetness.get(row.id)})),
        sources:state.sources.filter(row=>exact(row.id))});
    },
    dispose
  });
}
