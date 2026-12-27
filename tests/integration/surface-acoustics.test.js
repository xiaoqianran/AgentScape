import {expect,it} from 'vitest';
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