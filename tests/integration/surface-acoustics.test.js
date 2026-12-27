import {expect,it,vi} from 'vitest';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {mountSceneSurfaceAcoustics,surfaceAcousticsStateCodec} from '../../application/scene/SceneSurfaceAcoustics.js';
import {mountSceneHeater} from '../../application/scene/SceneHeater.js';
import {proveSurfaceAcoustics} from '../../examples/surface-acoustics/proof.mjs';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';

const open=({bundle,...options})=>bundle?openScenePackage(bundle,options):openScene(options);
it('reuses physical weather, heat and contact hearing across two authored worlds, saves and explicitly remounts',async()=>{
  installHeadlessAssetIO();
  const proof=await proveSurfaceAcoustics({open,mount:mountSceneSurfaceAcoustics,codec:surfaceAcousticsStateCodec,mountHeater:mountSceneHeater});
  expect(proof).toMatchObject({retiredCueBlocked:true,coveredWet:0,dryRadius:12});
  console.log('surface-acoustics-proof',JSON.stringify(proof));
},60000);

it('rejects unavailable geometry without partial mounting and binds only exact live records',async()=>{
  installHeadlessAssetIO();
  const scene=await open({project:{schema:'agentscape.scene-project',schemaVersion:1,name:'Probe admission',environment:{type:'builtin',id:'monument-hall'},objects:[]}});
  let mount;
  try{
    await scene.addModel({id:'surface',asset:'builtin://table',position:[0,0,3]});
    const surface={id:'surface',exposure:{type:'vertical-probe',localPosition:[0,.8,0]}};
    const world=managedHostWorld(scene),backend=world.physics.backend,original=backend.hasCapability;
    const before=scene.getRevision();
    backend.hasCapability=function(key){return key==='scene-query'?false:original.call(this,key);};
    try{expect(()=>mountSceneSurfaceAcoustics(scene,{surfaces:[surface]})).toThrow('SURFACE_ACOUSTICS_QUERY_UNAVAILABLE');}
    finally{backend.hasCapability=original;}
    expect(scene.getRevision()).toBe(before);
    mount=mountSceneSurfaceAcoustics(scene,{surfaces:[{...surface,wetness:.6}]});
    backend.hasCapability=function(key){return key==='scene-query'?false:original.call(this,key);};
    try{
      scene.step();
      expect(mount.read().surfaces[0]).toMatchObject({status:'active',wetness:.6,exposed:null});
    }finally{backend.hasCapability=original;mount.dispose();}
    expect(()=>mountSceneSurfaceAcoustics(scene,{surfaces:[surface,{...surface,id:'missing'}]})).toThrow('SURFACE_ACOUSTICS_TARGET_UNAVAILABLE');
    mount=mountSceneSurfaceAcoustics(scene,{surfaces:[{id:'surface',wetness:.7,exposure:{type:'authored',exposed:false}}]});
    expect(mount.read().surfaces[0]).toMatchObject({status:'active',wetness:.7,exposed:false});
    await scene.remove({id:'surface'});await scene.addModel({id:'surface',asset:'builtin://table',position:[0,0,3]});scene.step();
    expect(mount.read().surfaces[0]).toEqual({id:'surface',status:'retired',wetness:null,exposed:null});
    expect(mount.snapshot().surfaces).toEqual([]);
    mount.dispose();
    mount=mountSceneSurfaceAcoustics(scene,{surfaces:[{id:'surface',exposure:{type:'authored',exposed:true}}]});
    expect(mount.read().surfaces[0].wetness).toBe(0);
    scene.close();expect(()=>mount.read()).toThrow('SURFACE_ACOUSTICS_CLOSED');
  }finally{mount?.dispose();scene.close();}
},30000);

it('forgets only affected contact pairs and observed cues, not unrelated stable loads or authored sounds',async()=>{
  installHeadlessAssetIO();
  const scene=await open({project:{schema:'agentscape.scene-project',schemaVersion:1,name:'Independent brass weights',environment:{type:'builtin',id:'monument-hall'},objects:[]}});
  const body={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Brass weight',type:'test_weight',body:'dynamic',
    components:[{id:'Body',shape:'box',position:[0,0,0],size:[.24,.24,.24],color:'#997744',collision:true}],motions:[]};
  const events=[],tick=n=>{for(let i=0;i<n;i++)scene.step();};
  const callbackError=Error('intentional asynchronous sound observer failure');
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
  const contactImpact=()=>events.filter(e=>e.category==='contact.impact');
  const observed=()=>scene.observeAgents({actorIds:['ear'],view:'actor'}).observations[0].sounds;
  let mount;
  try{
    for(const [id,position] of [['left',[-2,2,6]],['right',[2,2,6]]])await scene.addModel({id,asset:body,position});
    await scene.addModel({id:'ear',asset:'builtin://agent',position:[0,0,6]});
    await scene.addModel({id:'sample_a',asset:'builtin://table',position:[-5,0,9]});
    await scene.addModel({id:'sample_b',asset:'builtin://table',position:[5,0,9]});
    mount=mountSceneSurfaceAcoustics(scene,{surfaces:['sample_a','sample_b'].map(id=>({id,exposure:{type:'authored',exposed:false}})),
      sources:['left','right'].map(id=>({id,material:'metal'})),onSound:async e=>{
        events.push(e);if(events.length===1)throw callbackError;
      }});
    for(let i=0;i<180&&contactImpact().length<2;i++)scene.step();
    expect(contactImpact().slice(0,2).map(e=>e.source).sort()).toEqual(['left','right']);
    expect(contactImpact()[0].tick).toBe(contactImpact()[1].tick);
    expect(observed()).toEqual([]);
    await new Promise(resolve=>setImmediate(resolve));
    expect(warn).toHaveBeenCalledWith(callbackError);
    // This remote sample was in no contact pair. Both queued genuine sounds
    // must survive its deletion, including the one dispatched second.
    await scene.remove({id:'sample_a'});scene.step();
    const heard=observed().filter(s=>s.category==='contact.impact');
    expect(heard.map(s=>s.source).sort()).toEqual(['left','right']);
    const world=managedHostWorld(scene);
    // Streaming residency must revoke the exact old audible observation; even
    // a same-record reactivation before the next tick cannot revive it.
    await world.setObjectActive('left',false);await world.setObjectActive('left',true);
    expect(observed().filter(s=>s.category==='contact.impact')).toEqual(heard.filter(s=>s.source==='right'));
    tick(150);
    const baseline=contactImpact().length;
    tick(10);expect(contactImpact()).toHaveLength(baseline);
    const before=['left','right'].map(id=>scene.inspectPhysics({id}).position);
    await scene.remove({id:'sample_b'});tick(10);
    expect(contactImpact()).toHaveLength(baseline);
    for(const [index,id] of ['left','right'].entries()){
      const position=scene.inspectPhysics({id}).position;
      expect(Math.hypot(...position.map((value,i)=>value-before[index][i]))).toBeLessThan(.001);
    }

    // A fresh real contact is still possible. The exact mount can cancel
    // that observed active cue without deleting an authored timeline sound.
    await scene.setTransform({id:'right',transform:{position:[2,2,6],quaternion:[0,0,0,1],scale:1}});
    for(let i=0;i<180&&!contactImpact().slice(baseline).some(e=>e.source==='right');i++)scene.step();
    expect(contactImpact().slice(baseline).some(e=>e.source==='right')).toBe(true);
    scene.step();expect(observed().some(s=>s.source==='right'&&s.category==='contact.impact')).toBe(true);
    world.timeline.schedule(world.simulation.tick+1,{kind:'sound',source:'right',category:'authored.notice',radius:9,ticks:8});
    scene.step();expect(observed().some(s=>s.category==='authored.notice')).toBe(true);
    mount.dispose();
    expect(observed().map(s=>s.category)).toEqual(['authored.notice']);
  }finally{warn.mockRestore();mount?.dispose();scene.close();}
},30000);