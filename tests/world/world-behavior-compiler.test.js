import { describe,expect,it } from 'vitest';
import { admitWorldBehavior,compileWorldBehaviorBundle } from '../../modules/world/compiler/WorldBehaviorCompiler.js';
import { normalizeWorldIR, serializeWorldIR, parseWorldIR } from '../../modules/world/spec/WorldIR.js';

const ir=()=>normalizeWorldIR({
  schema:'agentscape.world-ir',schemaVersion:1,revision:{id:'rev-b'},provenance:{source:'planner'},intent:{name:'Behavior Lab'},
  entities:[
    {id:'door',asset:{assetId:'cabinet'}},{id:'cup',asset:{assetId:'cup'}},{id:'table',asset:{assetId:'table'}},{id:'light',asset:{assetId:'light'}}
  ],
  interactions:[
    {id:'open-door',targetId:'door',capability:'open'},
    {id:'pick-cup',targetId:'cup',capability:'pickup'},
    {id:'place-cup',supportId:'table',capability:'place'},
    {id:'light-on',targetId:'light',capability:'switch',stateKey:'enabled',value:true}
  ],
  rules:[{id:'r1',event:'door.opened',condition:{kind:'equals',targetId:'light',stateKey:'enabled',value:false},effect:{kind:'set-state',targetId:'light',stateKey:'enabled',value:true}}]
});

describe('WorldBehaviorCompiler',()=>{
  it('compiles typed World IR interactions and rules into one revision-bound bundle',()=>{
    const bundle=compileWorldBehaviorBundle(ir());
    expect(bundle).toMatchObject({schema:'agentscape.world-behavior-bundle',schemaVersion:1,worldRevisionId:'rev-b'});
    expect(bundle.behaviorGraph.commands.map((x)=>x.capability)).toEqual(['OPEN','PICKUP','PLACE','SWITCH']);
    expect(bundle.ruleGraph.rules[0]).toMatchObject({id:'r1',effect:{kind:'set-state',targetId:'light',stateKey:'enabled',value:true}});
  });
  it('preserves a qualified arbitrary action in saved IR and checks trusted manifest admission',()=>{
    const input=ir();
    input.interactions=[{id:'deploy',targetId:'door',actorId:'worker',capability:'DEPLOY_CANOPY',name:'deploy_canopy',source:'asset',partName:'panel',args:{}}];
    const world=parseWorldIR(serializeWorldIR(input));
    expect(world.interactions).toEqual(input.interactions);
    const bundle=compileWorldBehaviorBundle(world);
    const manifest={id:'canopy',actions:['deploy_canopy'],parts:{panel:{actions:['deploy_canopy'],targets:{deploy_canopy:.5}}}};
    const options={resolvedAssets:[{id:'door',assetRef:{assetId:'canopy'}}],getManifest:()=>manifest};
    expect(admitWorldBehavior(bundle,options)).toMatchObject({status:'ready'});
    expect(admitWorldBehavior(bundle,{...options,getManifest:()=>({actions:['deploy_canopy']})})).toMatchObject({status:'rejected',issues:[{code:'BEHAVIOR_CAPABILITY_UNSUPPORTED'}]});
    const uninstalled=compileWorldBehaviorBundle({...world,interactions:[{...world.interactions[0],source:'future-plugin'}]});
    expect(admitWorldBehavior(uninstalled,options)).toMatchObject({status:'rejected',issues:[{code:'BEHAVIOR_PROVIDER_UNAVAILABLE'}]});
  });
  it('rejects interaction/rule references outside World IR entities before Runtime mutation',()=>{
    const bad=ir(); bad.interactions[0].targetId='missing';
    expect(()=>compileWorldBehaviorBundle(bad)).toThrow(/outside World IR entities/);
    const badRule=ir(); badRule.rules[0].effect.targetId='missing';
    expect(()=>compileWorldBehaviorBundle(badRule)).toThrow(/Rule target/);
  });
  it('admits behavior only when resolved manifests support executable capabilities',()=>{
    const bundle=compileWorldBehaviorBundle(ir());
    const resolvedAssets=[{id:'door',assetRef:{assetId:'cabinet'}},{id:'cup',assetRef:{assetId:'cup'}},{id:'table',assetRef:{assetId:'table'}},{id:'light',assetRef:{assetId:'light'}}];
    const manifests={cabinet:{actions:['open','close','move']},cup:{actions:['pickup','drop','place','move']},table:{actions:['move']},light:{actions:['move']}};
    expect(admitWorldBehavior(bundle,{resolvedAssets,getManifest:id=>manifests[id]})).toEqual({status:'ready',issues:[]});
    manifests.cabinet={actions:['move']};
    expect(admitWorldBehavior(bundle,{resolvedAssets,getManifest:id=>manifests[id]})).toMatchObject({status:'rejected',issues:[{code:'BEHAVIOR_CAPABILITY_UNSUPPORTED',targetId:'door',capability:'OPEN'}]});
  });
});

it('admits capabilityIntent only when the resolved asset exposes every requested capability',()=>{
  const world=normalizeWorldIR({
    schema:'agentscape.world-ir',schemaVersion:1,revision:{id:'rev-intent'},provenance:{source:'planner'},intent:{name:'Intent World'},
    entities:[{id:'door',asset:{assetId:'cabinet'},capabilityIntent:['open','close']}]
  });
  const bundle=compileWorldBehaviorBundle(world);
  expect(bundle.capabilityIntents).toEqual([{entityId:'door',capabilities:['OPEN','CLOSE']}]);
  expect(admitWorldBehavior(bundle,{resolvedAssets:[{id:'door',assetRef:{assetId:'cabinet'}}],getManifest:()=>({actions:['open','close','move']})})).toEqual({status:'ready',issues:[]});
  expect(admitWorldBehavior(bundle,{resolvedAssets:[{id:'door',assetRef:{assetId:'cabinet'}}],getManifest:()=>({actions:['open','move']})})).toMatchObject({
    status:'rejected',issues:[{code:'BEHAVIOR_CAPABILITY_INTENT_UNSUPPORTED',targetId:'door',capability:'CLOSE',assetId:'cabinet'}]
  });
});
