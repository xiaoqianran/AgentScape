import {describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {createSession} from '../../application/createSession.js';
import {createBlankWorld} from '../../modules/world/content/blankWorld.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {sampleKeyframe,keyframeCommandSchema} from '../../modules/world/runtime/simulation/WorldKeyframes.js';

const env=(id='sky',interpolation='linear')=>({kind:'environment',id,interpolation,keyframes:[
  {tick:0,value:{weather:'clear',daylight:1,wind:[0,0,0],sunAzimuth:350}},
  {tick:60,value:{weather:'fog',daylight:0,wind:[4,2,-2],sunAzimuth:10}}
]});
const pose=(position,quaternion=[0,0,0,1],scale=1)=>({position,quaternion,scale});
const transform=(targetId='marker',id='motion')=>({kind:'visualTransform',id,targetId,keyframes:[
  {tick:0,value:pose([0,2,0])},
  {tick:60,value:pose([4,4,0],[0,1,0,0],2)}
]});
const recipe={schema:'agentscape.asset-recipe',schemaVersion:1,id:'test/orbital_marker',parts:[{id:'beacon',geometry:{type:'box',size:[.4,.4,.4]}}]};
const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Orbital marker',environment:{type:'builtin',id:'monument-hall'},objects:[]};
async function fixture(){
 const session=createSession(null,{environmentFactory:()=>createBlankWorld({id:'keyframe-test'})});
 await session.world.init();
 return {...session,dispose(){session.scene.close();session.world.dispose();}};
}
const status=async scene=>(await scene.keyframes({operation:'status'})).value;
const step=(scene,count)=>{for(let i=0;i<count;i++)scene.step();};
describe('fixed-tick keyframe tracks',()=>{
 it('samples boundaries, discrete weather, shortest sun angle, smooth and step interpolation',()=>{
   expect(sampleKeyframe(env(),30)).toEqual({weather:'clear',daylight:.5,wind:[2,1,-1],sunAzimuth:0});
   expect(sampleKeyframe(env(),60).weather).toBe('fog');
   expect(sampleKeyframe(env('smooth','smooth'),15).daylight).toBeCloseTo(.84375);
   expect(sampleKeyframe(env('step','step'),59).daylight).toBe(1);
   const t=sampleKeyframe({...transform(),interpolation:'linear'},30);
   expect(t.position).toEqual([2,3,0]);expect(t.scale).toBe(1.5);
   expect(t.quaternion[1]).toBeCloseTo(Math.SQRT1_2);expect(t.quaternion[3]).toBeCloseTo(Math.SQRT1_2);
 });
 it('plays both channels deterministically, supports pause/seek, ends exactly and keeps physics absent',async()=>{
   const f=await fixture();
   try{
     await f.scene.addModel({id:'marker',asset:recipe});
     const before=f.scene.getRevision(),requestId=randomUUID();
     const request={operation:'replace',tracks:[env(),transform()]},options={expectedRevision:before,requestId};
     const first=await f.scene.keyframes(request,options);
     expect(await f.scene.keyframes(request,options)).toEqual(first);
     expect(first.value).toMatchObject({duration:60,playing:false,playhead:0,tickRate:60});
     expect(f.scene.getRevision()).toBe(before+1);
     await f.scene.keyframes({operation:'play'});const revision=f.scene.getRevision();
     step(f.scene,30);
     expect((await status(f.scene)).playhead).toBe(30);
     expect(f.world.timeline.environmentState().daylight).toBeCloseTo(.5);
     expect(f.world.store.get('marker').object.position.toArray()).toEqual([2,3,0]);
     expect(f.world.physics.getPosition('marker')).toBeFalsy();
     expect(f.scene.getRevision()).toBe(revision);
     await f.scene.keyframes({operation:'pause'});
     step(f.scene,10);expect((await status(f.scene)).playhead).toBe(30);
     await f.scene.keyframes({operation:'seek',tick:15});
     expect(f.world.store.get('marker').object.position.toArray()).toEqual([1,2.5,0]);
     await f.scene.keyframes({operation:'play'});step(f.scene,100);
     expect(await status(f.scene)).toMatchObject({playhead:60,playing:false});
     expect(f.world.timeline.environmentState().weather).toBe('fog');
     expect(f.world.store.get('marker').object.position.toArray()).toEqual([4,4,0]);
   }finally{f.dispose();}
 });
 it('validates limits, conflicts and physical targets without changing current tracks',async()=>{
   const f=await fixture();
   try{
     await f.scene.addModel({id:'actor',asset:'builtin://agent'});
     await f.scene.keyframes({operation:'replace',tracks:[env()]});
     const before=await status(f.scene),revision=f.scene.getRevision();
     for(const tracks of [[env(),env('duplicate')],[{...env(),keyframes:[env().keyframes[1]]}],[{...env(),keyframes:[...env().keyframes,env().keyframes[1]]}],Array.from({length:33},(_,i)=>({...transform('marker_'+i,'track_'+i)}))]){
       expect(keyframeCommandSchema.safeParse({operation:'replace',tracks}).success).toBe(false);
     }
     await expect(f.scene.keyframes({operation:'replace',tracks:[transform('actor')]})).rejects.toMatchObject({code:'KEYFRAME_TARGET_NOT_VISUAL'});
     await expect(f.scene.keyframes({operation:'replace',tracks:[transform('missing')]})).rejects.toMatchObject({code:'KEYFRAME_TARGET_NOT_VISUAL'});
     await expect(f.scene.keyframes({operation:'seek',tick:61})).rejects.toMatchObject({code:'KEYFRAME_SEEK_OUT_OF_RANGE'});
     await expect(f.scene.keyframes({operation:'pause'},{expectedRevision:revision+1})).rejects.toMatchObject({code:'REVISION_CONFLICT'});
     expect(()=>f.world.timeline.schedule(f.world.simulation.tick+10,{kind:'environment',weather:'rain',daylight:.7})).toThrow('KEYFRAME_ENVIRONMENT_CUE_CONFLICT');
     expect(await status(f.scene)).toEqual(before);expect(f.scene.getRevision()).toBe(revision);
     await f.scene.keyframes({operation:'replace',tracks:[]});
     f.world.timeline.schedule(f.world.simulation.tick+1,{kind:'environment',weather:'rain',daylight:.7});
     await expect(f.scene.keyframes({operation:'replace',tracks:[env()]})).rejects.toMatchObject({code:'KEYFRAME_ENVIRONMENT_CUE_CONFLICT'});
     step(f.scene,1);expect(f.world.timeline.environmentState().weather).toBe('rain');
   }finally{f.dispose();}
 });
 it('rolls back failing seek and removes tracks with deleted entities, restoring them with undo',async()=>{
   const f=await fixture();
   try{
     await f.scene.addModel({id:'marker',asset:recipe});
     await f.scene.keyframes({operation:'replace',tracks:[env(),transform()]});
     const before=await status(f.scene),revision=f.scene.getRevision();
     const original=f.world.applyObjectTransform.bind(f.world);let failed=false;
     const spy=vi.spyOn(f.world,'applyObjectTransform').mockImplementation((...args)=>{
       const result=original(...args);if(!failed){failed=true;throw new Error('after transform');}return result;
     });
     await expect(f.scene.keyframes({operation:'seek',tick:30})).rejects.toThrow('after transform');
     spy.mockRestore();
     expect(await status(f.scene)).toEqual(before);
     expect(f.world.store.get('marker').object.position.toArray()).toEqual([0,2,0]);
     expect(f.world.timeline.environmentState().daylight).toBe(1);
     expect(f.scene.getRevision()).toBe(revision);
     await f.scene.remove({id:'marker'});expect((await status(f.scene)).tracks.map(t=>t.id)).toEqual(['sky']);
     await f.scene.history({operation:'undo'});expect((await status(f.scene)).tracks.map(t=>t.id)).toEqual(['sky','motion']);
     await f.scene.keyframes({operation:'seek',tick:30});
     expect(f.world.store.get('marker').object.position.toArray()).toEqual([2,3,0]);
   }finally{f.dispose();}
 });
 it('restores the last successful visual/environment sample and stops if automatic playback throws',async()=>{
   const f=await fixture();
   try{
     await f.scene.addModel({id:'marker',asset:recipe});
     await f.scene.keyframes({operation:'replace',tracks:[env(),transform()]});
     await f.scene.keyframes({operation:'play'});step(f.scene,10);
     const previous=await status(f.scene),pose=f.world.store.get('marker').object.position.toArray();
     const original=f.world.applyObjectTransform.bind(f.world);let failed=false;
     const spy=vi.spyOn(f.world,'applyObjectTransform').mockImplementation((...args)=>{
       const result=original(...args);if(!failed){failed=true;throw new Error('frame failed');}return result;
     });
     step(f.scene,1);spy.mockRestore();
     expect(await status(f.scene)).toMatchObject({playhead:10,playing:false,environment:previous.environment,lastError:'KEYFRAME_PLAYBACK_FAILED'});
     expect(f.world.store.get('marker').object.position.toArray()).toEqual(pose);
     expect(f.world.faultCode).toBeFalsy();
     await f.scene.keyframes({operation:'play'});step(f.scene,1);
     expect(await status(f.scene)).toMatchObject({playhead:11,playing:true,lastError:null});
   }finally{f.dispose();}
 });
 it('round-trips playing tracks through portable ScenePackage and continues at the exact next tick',async()=>{
   const a=await openScene({project});let b;
   try{
     await a.addModel({id:'marker',asset:recipe});
     await a.keyframes({operation:'replace',tracks:[env(),transform()]});
     await a.keyframes({operation:'play'});step(a,20);
     b=await openScenePackage((await a.save()).value);
     expect(await status(b)).toEqual(await status(a));
     step(a,10);step(b,10);
     expect(await status(b)).toEqual(await status(a));
     expect(b.observe().objects.find(o=>o.id==='marker').transform).toEqual(a.observe().objects.find(o=>o.id==='marker').transform);
     expect((await status(b)).playhead).toBe(30);
   }finally{b?.close();a.close();}
 },30000);
});
