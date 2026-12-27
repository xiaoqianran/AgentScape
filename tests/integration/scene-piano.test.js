import {expect,it} from 'vitest';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {mountScenePianoKeys} from '../../application/scene/ScenePiano.js';

const model=(id,asset,position)=>({id,asset:'builtin://'+asset,level:'physical',transform:{position}});
const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Piano mechanisms',
  environment:{type:'builtin',id:'monument-hall'},objects:[
    model('piano_a','grand_piano',[-3,0,0]),model('piano_b','grand_piano',[3,0,0]),
    model('alice','agent',[-3,0,1.5]),model('bob','agent',[3,0,1.5]),
    model('unauthorized','agent',[-3.7,0,1.7]),model('fake','table',[0,0,-3])
  ]};
const cmd=(target,actor,midi=60)=>({action:'invoke',target,actor,name:'press_key',source:'project',args:{midi,velocity:.7}});
const tick=async(scene,count=24)=>{for(let i=0;i<count;i++){scene.step();await Promise.resolve();}};
const capability=(scene,id,actor)=>scene.inspect(id,{actor}).capabilities.find(x=>x.name==='press_key');

it('binds independently to two existing pianos, verifies actual key travel, and rejects unavailable actors',async()=>{
  const scene=await openScene({project});
  let a,b,reopened;
  try{
    await tick(scene);
    expect(()=>mountScenePianoKeys(scene,{id:'missing',actorId:'alice'})).toThrow('OBJECT_NOT_FOUND');
    expect(()=>mountScenePianoKeys(scene,{id:'fake',actorId:'alice'})).toThrow(/PIANO.*REQUIRED/);
    a=mountScenePianoKeys(scene,{id:'piano_a',actorId:'alice'});
    b=mountScenePianoKeys(scene,{id:'piano_b',actorId:'bob'});
    expect(()=>mountScenePianoKeys(scene,{id:'piano_a',actorId:'alice'})).toThrow('PROJECT_ENTITY_CONFLICT');
    expect(capability(scene,'piano_a','alice')).toMatchObject({source:'project',executor:'project-action',available:true});
    expect(capability(scene,'piano_a','unauthorized')).toMatchObject({available:false});
    expect(capability(scene,'piano_b','alice')).toMatchObject({available:false});
    expect(a.read()).toMatchObject({revision:0,keys:[],lastPress:null,audioMode:'unavailable'});
    expect(()=>scene.interactActor(cmd('piano_a','alice'))).toThrow('ACTION_UNSUPPORTED');
    const invalid=await scene.waitJob(scene.interact(cmd('piano_a','alice',20)).id);
    expect(invalid).toMatchObject({status:'failed',result:{diagnostics:[{code:'PROJECT_ACTION_ARGUMENTS_INVALID'}]}});
    const wrongActor=await scene.waitJob(scene.interact(cmd('piano_a','unauthorized')).id);
    expect(wrongActor).toMatchObject({status:'failed',result:{diagnostics:[{code:'PROJECT_ACTION_UNAVAILABLE'}]}});
    const first=scene.interact(cmd('piano_a','alice'));
    await tick(scene,5);
    expect(a.read().keys.find(key=>key.midi===60).travel).toBeGreaterThan(.006);
    expect(b.read().lastPress).toBeNull();
    await tick(scene);
    const result=await scene.waitJob(first.id);
    expect(result).toMatchObject({status:'succeeded',result:{verification:{status:'verified',evidence:{
      kind:'entity-key-travel',physicsVerified:false,note:{midi:60,keyId:'piano_a:key:60',timbre:'silent',released:true}
    }}}});
    expect(a.read().keys.find(key=>key.midi===60).travel).toBeLessThan(1e-6);
    const second=scene.interact(cmd('piano_b','bob',61));
    await tick(scene);
    expect(await scene.waitJob(second.id)).toMatchObject({status:'succeeded',result:{verification:{evidence:{
      note:{keyId:'piano_b:key:61',midi:61,revision:1}
    }}}});
    expect(a.read().lastPress.keyId).toBe('piano_a:key:60');

    const interrupted=scene.interact(cmd('piano_a','alice',62));
    await tick(scene,5);
    a.dispose();
    expect(await scene.waitJob(interrupted.id)).toMatchObject({status:'failed',result:{verification:{status:'unverified'}}});
    expect(a.read().lastPress).toBeNull();
    expect(()=>scene.interact(cmd('piano_a','alice'))).toThrow();
    expect(capability(scene,'piano_b','bob').available).toBe(true);

    reopened=await openScenePackage((await scene.save()).value);
    expect(()=>reopened.interact(cmd('piano_b','bob'))).toThrow();
    const fresh=mountScenePianoKeys(reopened,{id:'piano_b',actorId:'bob'});
    expect(fresh.read().revision).toBe(0);
    expect(capability(reopened,'piano_b','bob').available).toBe(true);
    reopened.close();reopened=null;
    expect(fresh.read().lastPress).toBeNull();

    await scene.remove({id:'piano_b'});
    expect(b.read().lastPress).toBeNull();
    expect(capability(scene,'piano_b','bob')).toMatchObject({available:false,reason:'PROJECT_ATTACHMENT_TARGET_MISSING'});
    const replacement={id:'piano_b',asset:'builtin://grand_piano',position:[3,0,0]};
    await expect(scene.addModel(replacement)).rejects.toThrow('DUPLICATE_ID');
    b.dispose();
    await scene.addModel(replacement);
    b=mountScenePianoKeys(scene,{id:'piano_b',actorId:'bob'});
    expect(capability(scene,'piano_b','bob').available).toBe(true);
  }finally{a?.dispose();b?.dispose();scene.close();reopened?.close();}
},30000);
