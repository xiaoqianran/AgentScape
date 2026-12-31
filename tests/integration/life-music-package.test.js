import {it,expect} from 'vitest';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {rehearse} from '../../apps/life/domain/music/Practice.mjs';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {assetManifests} from '../../modules/asset/registry/manifests/index.js';
import {assetDigest,canonicalAssetJson} from '../../modules/asset/model/AssetInputContracts.js';
import {mountLifeMusicHall,pianoId} from '../../apps/life/domain/music/LifeMusicHall.js';

const digest=value=>assetDigest(new TextEncoder().encode(canonicalAssetJson(value)));
const project=objects=>({schema:'agentscape.scene-project',schemaVersion:1,name:'music test',
  environment:{type:'builtin',id:'life-district'},objects});
const object=(id,asset,position)=>({id,asset:'builtin://'+asset,level:'physical',transform:{position}});
const m2='f80672410189a2e97257d344b463b4a76682bb1629a1a99a9b65e07db9361847';

it('registers a real fixed piano, rejects headless audio, keeps asset identity on archive restore',async()=>{
  const scene=await openScene({project:project([object('performer','agent',[-7,0,.7]),object(pianoId,'grand_piano',[-7,0,-1.6])])});
  let music,reopened;
  try{
    expect(scene.inspectPhysics({id:pianoId})).toMatchObject({source:'solver',bodyType:'fixed',colliderCount:2});
    music=mountLifeMusicHall(scene,{actorId:'performer'});
    expect(scene.inspect(pianoId,{actor:'performer'}).capabilities).toEqual(expect.arrayContaining([expect.objectContaining({name:'press_key',available:false,source:'project'})]));
    await expect(music.enableAudio()).rejects.toMatchObject({code:'AUDIO_RENDERING_REQUIRED'});
    await expect(music.pressKey(60)).rejects.toMatchObject({code:'PIANO_AUDIO_REQUIRED'});
    let ticks=0;
    const unsubscribe=scene.subscribeSimulationStep(dt=>{expect(dt).toBeCloseTo(1/60);ticks++;});
    scene.step();unsubscribe();scene.step();expect(ticks).toBe(1);
    const bundle=(await scene.save()).value;
    reopened=await openScenePackage(bundle);
    expect(reopened.inspectPhysics({id:pianoId})).toMatchObject({source:'solver',bodyType:'fixed',colliderCount:2});
    expect(reopened.inspectPhysics({id:pianoId}).position).toEqual(scene.inspectPhysics({id:pianoId}).position);
    bundle.lock.builtins=m2;
    await expect(openScenePackage(bundle)).rejects.toThrow('PROJECT_INTEGRITY_MISMATCH');
  }finally{music?.dispose();scene.close();reopened?.close();}
},30000);

it('accepts only exact former manifests and rejects a post-M2 commerce recipe under the M2 lock',async()=>{
  const {life_cushion,life_satchel,grand_piano,...previous}=assetManifests;
  const {desk_lamp,...old}=previous;
  expect(await digest(previous)).toBe(m2);
  const scene=await openScene({project:project([object('station','table',[-7,0,-1.6]),object('lamp','desk_lamp',[0,0,0])])});
  try{
    const bundle=(await scene.save()).value;
    bundle.lock.builtins=m2;
    const former=await openScenePackage(bundle);former.close();
    bundle.lock.builtins=await digest(old);
    await expect(openScenePackage(bundle)).rejects.toThrow('PROJECT_INTEGRITY_MISMATCH');
    // A fully recomputed content digest cannot legitimize a later asset under
    // the old manifest lock, including references not present in objects.
    bundle.lock.builtins=m2;
    bundle.snapshot.configuration={...bundle.snapshot.configuration,commerce:{version:1,tick:0,orders:[],transfers:[],
      inventory:[{ownerId:'station',itemId:'key',quantity:1,capacity:1}],
      recipes:[{productId:'instrument',stationId:'station',assetId:'grand_piano',inputs:[{itemId:'key',quantity:1}],durationTicks:0}]}};
    const {schema,schemaVersion,lock,...payload}=bundle;
    bundle.lock.content=await digest(payload);
    await expect(openScenePackage(bundle)).rejects.toThrow('PROJECT_INTEGRITY_MISMATCH');
  }finally{scene.close();}
},30000);

it('rehearses at an authored renamed and rotated piano without the default piano ID',async()=>{
  const target='west_room_piano',point={id:'keyboard',position:[0,0,1.7],forward:[0,0,-1]};
  const instrument={...object(target,'grand_piano',[-7,0,-1.6]),interactionPoints:[point],
    transform:{position:[-7,0,-1.6],quaternion:[0,Math.SQRT1_2,0,Math.SQRT1_2]}};
  const scene=await openScene({project:{...project([object('performer','agent',[-6,0,.7]),instrument]),schemaVersion:2}});
  try{
    const stance=scene.inspect(target).interactionPoints[0].world.position;
    const pump=async job=>{
      for(let i=0;i<3000&&scene.getJob(job.id).status==='running';i++){
        scene.step();if(i%12===0)await yieldTurn();else await Promise.resolve();
      }
      await scene.waitJob(job.id);
      expect(scene.getJob(job.id).result?.verification?.status).toBe('verified');
    };
    await pump(scene.interactActor({actor:'performer',action:'navigate',position:stance}));
    const touched=[];
    const skill=await rehearse(scene,'performer',undefined,0,async request=>{
      touched.push(request.target);await pump(scene.interact(request));
    },target);
    expect(touched).toEqual(Array(4).fill(target));
    expect(skill.notes.every(n=>n.peakMm>6)).toBe(true);
  }finally{scene.close();}
},30000);
