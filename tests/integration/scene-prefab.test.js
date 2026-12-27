import {describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {createSession} from '../../application/createSession.js';
import {createBlankWorld} from '../../modules/world/content/blankWorld.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {AgentScape} from '../../sdk/engine/src/index.ts';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {residentAffordances} from '../../apps/life/domain/residents/ResidentAffordances.mjs';
import {initial} from '../../apps/life/domain/residents/ResidentRuntime.mjs';
import {observatoryDraft,observatoryRecipe,observatoryCriteria} from '../../examples/evolution/observatoryInstrument.mjs';

const pose=(position,scale=1,quaternion=[0,0,0,1])=>({position,quaternion,scale});
const document={schema:'agentscape.prefab',schemaVersion:1,name:'Observation station',members:[
  {id:'observer',asset:'builtin://agent',level:'physical',transform:pose([0,0,0])},
  {id:'seat',asset:'builtin://chair',level:'physical',transform:pose([2,0,0])}
]};
async function fixture(){
  const session=createSession(null,{environmentFactory:()=>createBlankWorld({id:'prefab-test'})});
  await session.world.init();
  return {...session,dispose(){session.scene.close();session.world.dispose();}};
}
const input=(extra={})=>({operation:'instantiate',prefab:document,instanceId:'station',...extra});
describe('managed portable scene prefab',()=>{
  it('instantiates the group as one revision with rotated/scaled local positions, ID overrides and a single undo/redo',async()=>{
    const f=await fixture();
    try{
      const revision=f.scene.getRevision(),requestId=randomUUID();
      const request=input({requestId,expectedRevision:revision,transform:pose([4,0,4],2,[0,Math.SQRT1_2,0,Math.SQRT1_2]),overrides:[{memberId:'seat',id:'seat_custom',transform:pose([3,0,0],.5)}]});
      const [first,replay]=await Promise.all([f.scene.prefab(request),f.scene.prefab(request)]);
      expect(first).toEqual(replay);
      expect(first).toMatchObject({status:'succeeded',mutation:'committed',appliedCount:2,value:{committed:true,instances:[{memberId:'observer',id:'station_observer'},{memberId:'seat',id:'seat_custom'}]}});
      expect(f.scene.getRevision()).toBe(revision+1);
      expect(f.world.history.status().undo).toBe(1);
      expect(f.world.store.get('station_observer').object.scale.x).toBe(2);
      const position=f.world.physics.getPosition('seat_custom');
      expect(position[0]).toBeCloseTo(4,5);expect(position[2]).toBeCloseTo(-2,5);
      expect(f.world.store.get('seat_custom').object.scale.x).toBe(1);
      await expect(f.scene.prefab({...request,instanceId:'other'})).rejects.toMatchObject({code:'REQUEST_CONFLICT'});
      await f.scene.history({operation:'undo'});
      expect(f.world.store.size).toBe(0);
      await f.scene.history({operation:'redo'});
      expect(f.world.store.has('station_observer')).toBe(true);
      expect(f.world.physics.getPosition('seat_custom')[2]).toBeCloseTo(-2,5);
      const captured=(await f.scene.prefab({operation:'capture',name:'Station copy',ids:['station_observer','seat_custom']})).value;
      expect(captured.schemaVersion).toBe(1);
      expect(captured.members[0]).not.toHaveProperty('purposes');
      expect(captured.members[0].transform.position).toEqual([0,0,0]);
      expect(captured.members[1].transform.position[2]).toBeCloseTo(-6,5);
      expect(f.scene.getRevision()).toBe(revision+3);
    }finally{f.dispose();}
  });
  it('rejects invalid IDs, references, overrides and stale revisions before starting any spawn',async()=>{
    const f=await fixture();
    try{
      const spy=vi.spyOn(f.world.commands,'spawn'),revision=f.scene.getRevision();
      const invalid=[
        [input({overrides:[{memberId:'missing',id:'other'}]}),'PREFAB_OVERRIDE_INVALID'],
        [input({overrides:[{memberId:'seat',id:'station_observer'}]}),'DUPLICATE_ID'],
        [input({prefab:{...document,members:[...document.members.slice(0,1),{...document.members[1],asset:'builtin://not_available'}]}}),'ASSET_UNAVAILABLE'],
        [input({expectedRevision:revision+1}),'REVISION_CONFLICT'],
        [input({instanceId:'a'.repeat(64)}),'PREFAB_INSTANCE_ID_INVALID']
      ];
      for(const [request,code] of invalid)await expect(f.scene.prefab(request)).rejects.toMatchObject({code});
      await expect(f.scene.prefab(input({prefab:{...document,members:[document.members[0],document.members[0]]}}))).rejects.toThrow();
      const declared={need:'curiosity',recipe:'observation',version:'1.0.0'};
      for(const [schemaVersion,purposes] of [[1,[declared]],[2,[{...declared,version:'latest'}]],
        [2,[declared,declared]],[2,[{...declared,authorize:true}]]]){
        const prefab={...document,schemaVersion,members:[document.members[0],{...document.members[1],purposes}]};
        await expect(f.scene.prefab(input({prefab}))).rejects.toThrow();
      }
      expect(spy).not.toHaveBeenCalled();
      expect(f.world.store.size).toBe(0);expect(f.scene.getRevision()).toBe(revision);
      await f.scene.prefab(input());
      const oldCount=spy.mock.calls.length;
      await expect(f.scene.prefab(input())).rejects.toMatchObject({code:'DUPLICATE_ID'});
      expect(spy).toHaveBeenCalledTimes(oldCount);
    }finally{f.dispose();}
  });
  it('collects ID, asset and capability diagnostics without spawning, writing or recording history',async()=>{
    const f=await fixture();
    try {
      const spy=vi.spyOn(f.world.commands,'spawn'),revision=f.scene.getRevision(),history=f.world.history.status();
      const request={operation:'preflight',instanceId:'station',prefab:{...document,members:[
        {...document.members[0],asset:'builtin://not_available'},
        {...document.members[1],asset:'builtin://grand_piano',level:'interactive'}]},
        overrides:[{memberId:'seat',id:'station_observer'},{memberId:'unlisted',id:'other'}]};
      const report=await f.scene.prefab(request);
      expect(report).toMatchObject({status:'succeeded',mutation:'none',revision,value:{
        canInstantiate:false,authorization:'unchecked',sceneConditions:'unchecked',scope:'admission-only',
        members:[{memberId:'observer',assetStatus:'missing',levelStatus:'unchecked'},{memberId:'seat',assetStatus:'present',levelStatus:'unsupported'}],
        diagnostics:[
          {memberId:'unlisted',stage:'override',code:'PREFAB_OVERRIDE_INVALID'},
          {memberId:'observer',stage:'asset',code:'ASSET_UNAVAILABLE'},
          {memberId:'seat',stage:'id',code:'DUPLICATE_ID'},
          {memberId:'seat',stage:'asset',code:'CAPABILITY_UNAVAILABLE'}]
      }});
      await expect(f.scene.prefab({...request,expectedRevision:revision+1})).rejects.toMatchObject({code:'REVISION_CONFLICT'});
      await expect(f.scene.prefab({...request,requestId:randomUUID()})).rejects.toThrow();
      expect(spy).not.toHaveBeenCalled();
      expect(f.scene.getRevision()).toBe(revision);
      expect(f.world.history.status()).toEqual(history);
      expect(f.world.store.size).toBe(0);
      expect((await f.scene.prefab({...input(),operation:'preflight'})).value.canInstantiate).toBe(true);
    }finally{f.dispose();}
  });
  it('rolls back a later member failure including physics, history and revision',async()=>{
    const f=await fixture();
    try{
      await f.scene.addModel({id:'existing',asset:'builtin://chair',position:[-4,0,0]});
      const revision=f.scene.getRevision(),before=f.world.physics.captureState(),history=f.world.history.status();
      const spawn=f.world.commands.spawn.bind(f.world.commands);
      const injected=vi.spyOn(f.world.commands,'spawn').mockImplementation(async(asset,options)=>{
        if(options.id==='station_seat')throw Object.assign(new Error('Injected second member failure'),{code:'PREFAB_TEST_FAILURE'});
        return spawn(asset,options);
      });
      await expect(f.scene.prefab(input())).rejects.toMatchObject({code:'PREFAB_TEST_FAILURE'});
      expect(f.world.store.list().map(([id])=>id)).toEqual(['existing']);
      expect(f.world.entities.has('station_observer')).toBe(false);
      expect(f.world.physics.getPosition('station_observer')).toBeFalsy();
      expect(f.world.physics.captureState()).toEqual(before);
      expect(f.world.history.status()).toEqual(history);expect(f.scene.getRevision()).toBe(revision);
      injected.mockRestore();
      expect((await f.scene.prefab(input())).value.committed).toBe(true);
    }finally{f.dispose();}
  });
  it('ports a JSON prefab to another real scene, preserves instances after scene package save/reopen and keeps instances independent',async()=>{
    const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Station',environment:{type:'builtin',id:'monument-hall'},objects:[]};
    const source=await openScene({project}),target=await openScene({project});
    let restored;
    try{
      await source.prefab(input());
      const captured=JSON.parse(JSON.stringify((await source.prefab({operation:'capture',name:'Observation station',ids:['station_observer','station_seat']})).value));
      await target.prefab({operation:'instantiate',prefab:captured,instanceId:'alpha',transform:pose([-5,0,0])});
      await target.prefab({operation:'instantiate',prefab:captured,instanceId:'beta',transform:pose([5,0,0])});
      await target.setTransform({id:'alpha_station_seat',transform:pose([-2,0,2])});
      expect(target.observe().objects.find(x=>x.id==='beta_station_seat').transform.position).toEqual([7,0,0]);
      expect(source.observe().objects.find(x=>x.id==='station_seat').transform.position).toEqual([2,0,0]);
      const saved=await target.save();restored=await openScenePackage(saved.value);
      expect(restored.observe().objects.map(x=>x.id).sort()).toEqual(['alpha_station_observer','alpha_station_seat','beta_station_observer','beta_station_seat']);
      expect(restored.observe().objects.find(x=>x.id==='alpha_station_seat').transform.position).toEqual([-2,0,2]);
    }finally{restored?.close();target.close();source.close();}
  },30000);
  it('captures generated immutable asset references and requires the dependency in a separate registry',async()=>{
    const a=await fixture(),b=await fixture();
    const recipe={schema:'agentscape.asset-recipe',schemaVersion:1,id:'test/weather_station',parts:[{id:'sensor',geometry:{type:'box',size:[.3,.4,.3]}}]};
    try{
      await a.scene.addModel({id:'sensor',asset:recipe,position:[0,1,0]});
      const {value:prefab}=await a.scene.prefab({operation:'capture',name:'Weather station',ids:['sensor']});
      expect(prefab.members[0].asset).toMatch(/^asset:\/\/sha256\/[a-f0-9]{64}$/);
      await expect(b.scene.prefab({operation:'instantiate',prefab,instanceId:'weather'})).rejects.toMatchObject({code:'ASSET_UNAVAILABLE'});
      await b.scene.addModel({id:'source_sensor',asset:recipe,position:[0,1,0]});
      expect((await b.scene.prefab({operation:'instantiate',prefab,instanceId:'weather',transform:pose([2,1,0])})).value.committed).toBe(true);
      expect(b.world.store.get('weather_sensor').assetId).toBe(a.world.store.get('sensor').assetId);
    }finally{a.dispose();b.dispose();}
  },30000);
});

it('preserves a mechanical purpose across capture, undo/redo, and save without copying host authority',async()=>{
  installHeadlessAssetIO();
  const assets=()=>createAssetModule({volatile:true,gltfLoader:createHeadlessGLTFLoader(),manifestStore:null,libraryStore:null});
  const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Azimuth comparison',environment:{type:'builtin',id:'monument-hall'},objects:[]};
  const scene=await openScene({project,assetModule:assets()});
  let restored;
  const actor='observer',purpose={need:'curiosity',recipe:observatoryRecipe.id,version:observatoryRecipe.version};
  const recipes=[{recipe:observatoryRecipe,criteria:observatoryCriteria}];
  const targets=['control','copy_dial','dial'];
  const actions=(handle,authorize=()=>true,catalog=recipes)=>residentAffordances({
    recipes:catalog,authorize,needLevel:()=>90
  }).rank(handle,actor,initial(),0).map(offer=>offer.action.split(':')[1]).sort();
  try{
    await scene.addModel({id:actor,asset:'builtin://agent',position:[0,0,0]});
    await scene.addModel({id:'dial',asset:observatoryDraft,position:[-2,0,-4],purposes:[purpose]});
    const {value:captured}=await scene.prefab({operation:'capture',name:'Azimuth dial',ids:['dial']});
    const prefab=JSON.parse(JSON.stringify(captured));
    expect(prefab).toEqual({schema:'agentscape.prefab',schemaVersion:2,name:'Azimuth dial',members:[
      {id:'dial',level:'interactive',asset:expect.stringMatching(/^asset:\/\/sha256\/[a-f0-9]{64}$/),
        transform:pose([0,0,0]),purposes:[purpose]}
    ]});
    await scene.addModel({id:'control',asset:prefab.members[0].asset,position:[2,0,-4],purposes:[purpose]});
    const revision=scene.getRevision();
    await scene.prefab({operation:'instantiate',prefab,instanceId:'copy',transform:pose([0,0,-4])});
    expect(scene.getRevision()).toBe(revision+1);
    prefab.members[0].purposes[0].version='9.9.9';
    for(let i=0;i<30;i++)scene.step();
    expect(scene.observeAgents({actorIds:[actor],view:'actor'}).observations[0].observations.map(({id})=>id).sort()).toEqual(targets);
    expect(actions(scene)).toEqual(targets);
    expect(actions(scene,({target})=>target==='control')).toEqual(['control']);
    expect(actions(scene,()=>true,[])).toEqual([]);
    expect(actions(scene,()=>true,[{...recipes[0],recipe:{...observatoryRecipe,version:'2.0.0'}}])).toEqual([]);
    await scene.history({operation:'undo'});
    expect(actions(scene)).toEqual(['control','dial']);
    await scene.history({operation:'redo'});
    expect(actions(scene)).toEqual(targets);
    await scene.setTransform({id:'copy_dial',transform:pose([.25,0,-4])});
    expect(scene.observe().objects.find(item=>item.id==='dial').transform.position[0]).toBe(-2);
    const saved=(await scene.save()).value;
    expect(saved.project.objects.filter(item=>targets.includes(item.id)).map(item=>item.purposes)).toEqual([[purpose],[purpose],[purpose]]);
    restored=await openScenePackage(JSON.stringify(saved),{assetModule:assets()});
    expect(actions(restored)).toEqual(targets);
    expect(restored.inspect('copy_dial',{actor}).purposes).toEqual([purpose]);
    expect(actions(restored,({target})=>target==='control')).toEqual(['control']);
  }finally{restored?.close();scene.close();}
},30000);

it('preflights a real portable instrument in a different SDK world, verifies installation/version and rechecks actual resident authority after reopen',async()=>{
  installHeadlessAssetIO();
  const assets=()=>createAssetModule({volatile:true,gltfLoader:createHeadlessGLTFLoader(),manifestStore:null,libraryStore:null});
  const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Instrument dependency',environment:{type:'builtin',id:'monument-hall'},objects:[]};
  const purpose={need:'curiosity',recipe:observatoryRecipe.id,version:observatoryRecipe.version};
  const unknown={...purpose,version:'9.9.9'};
  let authorized=false;
  const usage=residentAffordances({recipes:[{recipe:observatoryRecipe,criteria:observatoryCriteria}],
    authorize:({actor,target})=>authorized&&actor==='observer'&&target==='copy_dial',needLevel:()=>90});
  const source=await openScene({project,assetModule:assets()});
  const target=await AgentScape.open({project,assetModule:assets(),hasPurposeRecipe:usage.hasRecipe});
  let restored;
  try{
    await source.addModel({id:'dial',asset:observatoryDraft,position:[0,0,-4],purposes:[purpose,unknown]});
    const prefab=(await source.prefab({operation:'capture',name:'Portable instrument',ids:['dial']})).value;
    // A plain scene has no trusted recipe catalog, not a missing-recipe verdict.
    expect((await source.prefab({operation:'preflight',prefab,instanceId:'copy'})).value.members[0].purposes)
      .toEqual([{...purpose,status:'unchecked'},{...unknown,status:'unchecked'}]);
    const request={prefab,instanceId:'copy',transform:pose([0,0,-4])};
    const revision=target.getRevision();
    const missing=await target.prefab({...request,operation:'preflight'});
    expect(missing).toMatchObject({revision,mutation:'none',value:{canInstantiate:false,
      members:[{assetStatus:'missing',levelStatus:'unchecked',purposes:[{...purpose,status:'available'},{...unknown,status:'missing'}]}],
      diagnostics:[{memberId:'dial',stage:'asset',code:'ASSET_UNAVAILABLE'}]}});
    await expect(target.prefab({...request,operation:'instantiate'})).rejects.toMatchObject({code:'ASSET_UNAVAILABLE'});
    expect(target.getRevision()).toBe(revision);
    expect(target.observe().objects).toEqual([]);
    await target.addModel({id:'installed',asset:observatoryDraft,position:[7,0,-8]});
    await target.addModel({id:'observer',asset:'builtin://agent',position:[0,0,0]});
    const ready=await target.prefab({...request,operation:'preflight'});
    expect(ready.value).toMatchObject({canInstantiate:true,authorization:'unchecked',sceneConditions:'unchecked',
      members:[{assetStatus:'present',levelStatus:'supported',purposes:[{...purpose,status:'available'},{...unknown,status:'missing'}]}],diagnostics:[]});
    await target.prefab({...request,operation:'instantiate',expectedRevision:ready.revision});
    restored=await AgentScape.open({bundle:(await target.save()).value,assetModule:assets(),hasPurposeRecipe:usage.hasRecipe});
    const reopened=await restored.prefab({...request,instanceId:'another',operation:'preflight'});
    expect(reopened.value.members[0].purposes).toEqual([{...purpose,status:'available'},{...unknown,status:'missing'}]);
    for(let i=0;i<30;i++)restored.step();
    expect(usage.rank(restored,'observer',initial(),0)).toEqual([]);
    authorized=true;
    const [offer]=usage.rank(restored,'observer',initial(),0);
    expect(offer.action).toBe('use:copy_dial:'+purpose.recipe+'@'+purpose.version);
    const waitJob=async({scene,job})=>{
      for(let i=0;i<12000&&scene.getJob(job.id).status==='running';i++){
        scene.step();if(i%12===0)await new Promise(resolve=>setTimeout(resolve,0));else await Promise.resolve();
      }
    };
    const outcome=await usage.execute(restored,'observer',offer.action,waitJob);
    expect(outcome).toMatchObject({verified:true,jobs:[expect.any(String),expect.any(String)]});
    for(const id of outcome.jobs)expect(restored.getJob(id).result.outcome.physicsVerified).toBe(true);
    authorized=false;
    expect((await usage.execute(restored,'observer',offer.action,waitJob)).verified).toBe(false);
  }finally{restored?.close();target.close();source.close();}
},60000);
