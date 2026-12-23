import {describe,it,expect} from 'vitest';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {assetManifests} from '../../modules/asset/registry/manifests/index.js';
import {createBlankWorld} from '../../modules/world/content/blankWorld.js';
import {createWorldRuntime,registerSceneRuntimeSkills} from '../../application/createWorldRuntime.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {createSceneFacade} from '../../application/scene/SceneFacade.js';
import {buildWorldProposal} from '../../modules/world/spec/WorldPlannerProposal.js';
import {WorldBuilder} from '../../modules/world/build/WorldBuilder.js';
import {pumpScene} from '../helpers/pumpScene.js';

const body=(seed,entrySide='north')=>({
  intent:{name:'社区咖啡工作间',description:'顾客从入口进入，左右两侧为接单台和取餐台，中间留通道。邻侧有共享桌。'},
  entities:[
    {id:'visitor',asset:{assetId:'agent'}},
    {id:'order',asset:{assetId:'table'}},
    {id:'delivery',asset:{assetId:'table'}},
    {id:'shared',asset:{assetId:'table'}},
    {id:'seat_a',asset:{assetId:'chair'}},
    {id:'seat_b',asset:{assetId:'chair'}},
    {id:'drink',asset:{assetId:'cup'},capabilityIntent:['PICKUP']}
  ],
  spatial:{relations:[{subject:'drink',predicate:'ON',object:'order',surfaceId:'top'}],
    accessLayout:{actorId:'visitor',entrySide,aisleWidth:1.6,seed,stations:[{entityId:'order',side:'left'},{entityId:'delivery',side:'right'}]}},
  interactions:[],rules:[],acceptance:[{id:'initial-drink',kind:'relation-exists',subject:'drink',predicate:'ON',object:'order'}]
});
const plan=(seed,side)=>buildWorldProposal(body(seed,side),{revisionId:'cafe-'+seed}).worldIR;
async function fixture({block=false}={}){
  const environment=createBlankWorld({id:'industrial-cabinet-lab'});
  if(block)environment.colliders.push({shape:'box',halfExtents:[.6,1,1],translation:[0,1,0]});
  const assets=createAssetModule({volatile:true,manifests:Object.fromEntries(['agent','cup','table','chair'].map(id=>[id,structuredClone(assetManifests[id])])),manifestStore:null,libraryStore:null});
  const world=createWorldRuntime({assetModule:assets,environmentFactory:()=>environment});
  registerSceneRuntimeSkills(world);
  await world.init();
  const scene=createSceneFacade(world,{ownsWorld:true,name:'Community cafe'});
  world.simulation.play();
  return {world,scene,builder:new WorldBuilder(world)};
}
async function complete(scene,input){
  const job=scene.interact(input);
  return pumpScene(scene,scene.waitJob(job.id),{maxSteps:7200});
}
describe('community cafe access layout from data-only WorldIR',()=>{
  it.each([[21,'north'],[49,'south'],[81,'east'],[107,'west'],[333,'north'],[712,'east'],[1601,'south'],[9871,'west']])('builds held-out seed %s (%s) with real current paths',async(seed,side)=>{
    const {world,scene,builder}=await fixture();
    try{
      expect(world.store.list()).toHaveLength(0);
      const result=await builder.run(plan(seed,side));
      expect(result.status,JSON.stringify(result.admission)).toBe('world-ready');
      const access=result.admission.layout.access;
      expect(access.checks).toHaveLength(3);
      expect(access.checks.every(check=>check.reachable&&check.path.length>0)).toBe(true);
      expect(world.store.list()).toHaveLength(7);
      expect(access.physicsSamples).toBeGreaterThan(100);
      if(seed===21||seed===81){
        for(let n=0;n<30;n++)scene.step();
        const reached=await complete(scene,{actor:'visitor',action:'navigate',position:access.approaches.find(a=>a.entityId==='order').position});
        expect(reached,JSON.stringify(reached)).toMatchObject({status:'succeeded',result:{value:{status:'arrived'}}});
        const picked=await complete(scene,{actor:'visitor',action:'pickup',target:'drink'});
        expect(picked,JSON.stringify(picked)).toMatchObject({status:'succeeded',result:{verification:{status:'verified'}}});
        const placed=await complete(scene,{actor:'visitor',action:'place',target:'delivery',surfaceId:'top'});
        expect(placed,JSON.stringify(placed)).toMatchObject({status:'succeeded',result:{verification:{status:'verified'}}});
        expect(world.interactions.heldByAgent('visitor')).toBeFalsy();
        expect(world.sceneGraph.list({subject:'drink',predicate:'ON',object:'delivery'})).toHaveLength(1);
        if(seed===21){
          const bundle=(await scene.save()).value;
          const reopened=await openScenePackage(bundle);
          try{
            const criteria=[{id:'pickup-proof',kind:'interaction-verified',targetId:'drink',capability:'PICKUP'}];
            expect(reopened.verify(criteria).value.status).toBe('world-incomplete');
            const pickAgain=await complete(reopened,{actor:'visitor',action:'pickup',target:'drink'});
            expect(pickAgain.result.verification.status).toBe('verified');
            const back=await complete(reopened,{actor:'visitor',action:'place',target:'order',surfaceId:'top'});
            expect(back.result.verification.status).toBe('verified');
            expect(reopened.verify([{id:'returned',kind:'relation-exists',subject:'drink',predicate:'ON',object:'order'}]).value.status).toBe('world-accepted');
          }finally{reopened.close();}
        }
      }
    }finally{scene.close();}
  },30000);
  it('produces identical poses on replay, not an already-built cafe',async()=>{
    const {world,scene,builder}=await fixture();
    try{
      const input=plan(10279,'west');
      const a=await builder.run(input),b=await builder.run(input);
      expect([a.status,b.status]).toEqual(['world-ready','world-ready']);
      expect(a.admission.layout.placements).toEqual(b.admission.layout.placements);
      expect(a.admission.layout.access.approaches).toEqual(b.admission.layout.access.approaches);
      const c=await builder.run(plan(40519,'west'));
      expect(c.status).toBe('world-ready');
      expect(c.admission.layout.placements).not.toEqual(b.admission.layout.placements);
    }finally{scene.close();}
  },30000);
  it('rejects unknown station, coordinates on a service station and untyped fields',()=>{
    const proposal=body(21);
    proposal.spatial.accessLayout.stations[0].entityId='missing';
    expect(()=>buildWorldProposal(proposal,{revisionId:'invalid'})).toThrow(/unknown entity/);
    proposal.spatial.accessLayout.stations[0].entityId='order';
    proposal.entities[1].transform={position:[0,0,0]};
    expect(()=>buildWorldProposal(proposal,{revisionId:'invalid'})).toThrow(/relocation/);
    delete proposal.entities[1].transform;
    proposal.spatial.accessLayout.ignoreCollision=true;
    expect(()=>buildWorldProposal(proposal,{revisionId:'invalid'})).toThrow(/unknown field/);
  });
  it('rejects a real Rapier obstacle across the otherwise clear straight aisle',async()=>{
    const {world,scene,builder}=await fixture({block:true});
    try{
      const result=await builder.run(plan(21,'north'));
      expect(result).toMatchObject({status:'world-rejected',rolledBack:true,reason:'ACCESS_PHYSICS_BLOCKED'});
      expect(world.store.list()).toHaveLength(0);
    }finally{scene.close();}
  },30000);
  it('rejects undersized aisle and keeps the prior world intact',async()=>{
    const {world,scene,builder}=await fixture();
    try{
      await world.spawn('cup',{id:'previous',position:[-2,.01,-2]});
      const bad=plan(21,'north');bad.spatial.accessLayout.aisleWidth=.8;
      const result=await builder.run(bad);
      expect(result).toMatchObject({status:'world-rejected',rolledBack:true,reason:'ACCESS_AISLE_TOO_NARROW'});
      expect(world.store.list().map(([id])=>id)).toEqual(['previous']);
    }finally{scene.close();}
  },30000);
});
