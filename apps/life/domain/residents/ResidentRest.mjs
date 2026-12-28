import * as THREE from 'three';
import {readFile} from 'node:fs/promises';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {managedHostWorld} from '../../../../application/scene/ManagedHostBindings.js';
import {mountSceneRestPose} from '../../../../application/scene/SceneRestPoses.js';
import {recipeSchema,canonicalAssetJson,assetDigest} from '../../../../modules/asset/model/AssetInputContracts.js';

const fail=code=>Object.assign(new Error(code),{code});
const denied=(reason,jobs=[])=>({verified:false,reason,jobs});
const verified=job=>job?.status==='succeeded'&&job.result?.verification?.status==='verified';
const collider=(size,translation)=>({shape:'box',halfExtents:size.map(n=>n/2),translation});
const fixture=(id,mode,position,width,depth,height)=>({id,mode,position,
  slot:{localPosition:[0,height,0],width,depth,floorOffset:height,standingOffset:mode==='sit'?.60:.50,maxLoad:100},
  recipe:{schema:'agentscape.asset-recipe',schemaVersion:1,id:'life-optional/'+mode+'-support',
    parts:[{id:'support',position:[0,height-(mode==='sit'?.035:height/2),0],geometry:{type:'box',size:[width,mode==='sit'?.07:height,depth]}}],
    capabilities:{level:'physical',physics:{body:'fixed',mass:1,friction:.5,colliders:[collider([width,mode==='sit'?.07:height,depth],[0,height-(mode==='sit'?.035:height/2),0])]}}}
});
// Example opt-in content only. Keep the home entrance clear of carrying routes.
// Existing scenes retain their authored fixture transforms; this is not a migration.
export const residentRestFixtures=()=>[
  fixture('rest_seat','sit',[-4.85,0,1.15],.68,.30,.29),
  fixture('rest_bed','lie',[-8.75,0,-.20],.70,1.35,.34)
];
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const bindings=new WeakMap();
const exactBinding=(scene,id,binding)=>{
  const world=managedHostWorld(scene),trusted=bindings.get(binding);
  return trusted?.world===world&&trusted.id===id&&world.store.has(id)&&world.store.get(id)===trusted.record;
};
export async function ensureResidentRestFixtures(scene,definitions=[],{create=true}={}){
  const world=managedHostWorld(scene);
  const admitted=[];
  for(const d of definitions){
    if(!world.store.has(d.id)){
      if(!create)continue;
      const result=await scene.addModel({id:d.id,asset:d.recipe,position:d.position});
      if(result.status!=='succeeded')throw fail('REST_FIXTURE_REJECTED');
    }
    const record=world.store.get(d.id),physical=scene.inspectPhysics({id:d.id});
    const recipe=recipeSchema.parse(d.recipe);
    const expectedAssetId='asset_'+await assetDigest(new TextEncoder().encode(canonicalAssetJson({recipe,compiler:'v2-input-1'})));
    const actual=record.manifest.physics?.colliders,expected=d.recipe.capabilities.physics.colliders;
    // Portable archives retain the content-addressed compiled key; compiler
    // provenance may omit the full recipe. Verify it too when present.
    if(record.assetId!==expectedAssetId||record.manifest.source?.kind!=='compiled'||record.manifest.source.key!==expectedAssetId||
      (record.manifest.provenance?.recipe&&canonicalAssetJson(record.manifest.provenance.recipe)!==canonicalAssetJson(recipe))||
      physical.source!=='solver'||physical.bodyType!=='fixed'||physical.colliderCount!==expected.length||
      !actual||actual.length!==expected.length||actual.some((c,i)=>c.shape!==expected[i].shape||
        !eq(c.halfExtents,expected[i].halfExtents)||!eq(c.translation,expected[i].translation)))
      throw fail('REST_FIXTURE_IDENTITY_MISMATCH');
    const binding=Object.freeze({});bindings.set(binding,{world,id:d.id,record});
    admitted.push({id:d.id,mode:d.mode,slot:d.slot,binding});
  }
  return admitted;
}

export function validateRestConfiguration(config){
  if(config==null)return null;
  if(!Array.isArray(config.definitions)||config.definitions.length>16||typeof config.authorize!=='function'||
    config.definitions.some(d=>!d||typeof d.id!=='string'||!['sit','lie'].includes(d.mode)||!d.slot||!d.recipe)||
    new Set(config.definitions.map(d=>d.id)).size!==config.definitions.length)throw fail('REST_CONFIG_INVALID');
  return {definitions:structuredClone(config.definitions),authorize:config.authorize};
}
export function selectResidentRest(scene,actorId,definitions,config,energy){
  const actor=scene.inspectPhysics({id:actorId}).position;
  const candidates=[];
  for(const d of definitions){
    if(config.authorize({actorId,targetId:d.id,mode:d.mode})!==true||!exactBinding(scene,d.id,d.binding))continue;
    try{
      const pose=scene.inspectPhysics({id:d.id});
      if(pose.source==='solver'&&pose.bodyType==='fixed')
        candidates.push({...d,distance:Math.hypot(...pose.position.map((n,i)=>n-actor[i]))});
    }catch{/* Removed/unavailable support is not a grant. */}
  }
  const preferred=energy<=60?'lie':'sit';
  return candidates.sort((a,b)=>Number(b.mode===preferred)-Number(a.mode===preferred)||a.distance-b.distance||a.id.localeCompare(b.id))[0]??null;
}
export function restHistoryEvidence(definition,result){
  const ev=result.evidence;
  if(!result.verified||!ev?.supported||result.jobs.length!==3)throw fail('REST_UNVERIFIED');
  const points=definition.mode==='lie'?ev.points.map(p=>({bone:p.bone,point:p.point,supportHit:p.supportHit,supportId:p.supportId})):
    [{bone:'hips',point:ev.pelvis,supportHit:ev.seatHit.point,supportId:ev.seatHit.id},
      ...ev.feet.map((point,i)=>({bone:i?'footr':'footl',point,supportHit:ev.floorHits[i].point,supportId:ev.floorHits[i].id}))];
  return {targetId:definition.id,mode:definition.mode,jobs:result.jobs,entry:definition.mode==='lie'?'lying':'seated',exit:'standing',
    kind:'kinematic-supported-posture',physicsVerified:false,loadBearingVerified:false,points:points.map(p=>({...p,point:p.point.map(n=>n===0?0:n),supportHit:p.supportHit.map(n=>n===0?0:n)}))};
}

// In a rendererless Life host the same bundled actor rig is loaded lazily,
// without decoding image assets which are never displayed. No fake joints.
export async function prepareResidentRestRig(scene,actorId){
  const world=managedHostWorld(scene),record=world.store.get(actorId),actor=record.object;
  if(actor.getObjectByName('AgentScapeRobotRoot')&&actor.animations?.some(c=>c.name==='Standing'))return;
  if(record.assetId!=='agent'||world.rendering)throw fail('REST_RIG_UNAVAILABLE');
  const data=await readFile(new URL('../../../../public/assets/agent-robot.glb',import.meta.url));
  const loader=new GLTFLoader().register(()=>({name:'HeadlessRigNoImages',loadTexture:()=>Promise.resolve(new THREE.Texture())}));
  const gltf=await loader.parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
  if(!world.store.has(actorId)||world.store.get(actorId)!==record||!gltf.scene.getObjectByName('AgentScapeRobotRoot'))
    throw fail('REST_RIG_UNAVAILABLE');
  actor.add(gltf.scene);actor.animations=gltf.animations;actor.updateMatrixWorld(true);
}

/** Authorized caller supplies a selected host-bound slot and existing job pump. */
export async function performResidentRest(scene,{actorId,waitJob,mode='sit',id,slot,binding}){
  const jobs=[];let mount,retired=false;
  const run=async request=>{
    const job=scene.interact(request);
    await waitJob({job});
    const result=await scene.waitJob(job.id);
    jobs.push(job.id);
    if(!verified(result))throw fail(result.result?.diagnostics?.[0]?.code??result.result?.outcome?.reason??'REST_UNVERIFIED');
    return result;
  };
  try{
    if(typeof waitJob!=='function'||!id||!slot||!exactBinding(scene,id,binding))throw fail('REST_SCOPE_INVALID');
    await prepareResidentRestRig(scene,actorId);
    mount=mountSceneRestPose(scene,{id,actorId,slot,mode});
    await run({action:'navigate',actor:actorId,position:mount.approachPosition()});
    await run({action:'invoke',source:'project',actor:actorId,target:id,name:mount.enter,args:{}});
    const entered=mount.read();
    if(entered.evidence?.supported!==true)throw fail('REST_SUPPORT_UNVERIFIED');
    // A bounded simulated rest episode; the scheduler owns longer elapsed time.
    for(let i=0;i<30;i++)scene.step();
    if(!mount.read().evidence?.supported)throw fail('REST_SUPPORT_LOST');
    await run({action:'invoke',source:'project',actor:actorId,target:id,name:mount.leave,args:{}});
    if(mount.read().posture!=='standing')throw fail('REST_EXIT_UNVERIFIED');
    return {verified:true,jobs,evidence:entered.evidence};
  }catch(error){
    // Never silently stand into an occupied exit or claim rest after failure.
    if(mount&&mount.read().posture!=='standing'){retired=true;return {...denied(error.code||'REST_FAILED',jobs),recoveryRequired:true};}
    return denied(error.code||'REST_FAILED',jobs);
  }finally{if(!retired)mount?.dispose();}
}
