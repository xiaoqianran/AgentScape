import {describe,it,expect} from 'vitest';
import {buildCumulus,grid} from '../../modules/rendering/cloud-lab/cumulus.js';
import {createCumulusLayer} from '../../modules/world/content/CloudPresets.js';
import {findProjectEnvironment,DEFAULT_ENVIRONMENT} from '../../modules/world/content/environments.js';
import {parseSceneProject} from '../../application/scene/SceneProject.js';
import {timelineEnvironmentSchema} from '../../modules/world/runtime/simulation/TimelineEnvironment.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {sampleKeyframe} from '../../modules/world/runtime/simulation/WorldKeyframes.js';
describe('Cloud Lab cumulus environment asset',()=>{
 it('generates bounded reproducible shape data with a nonempty interior and clear edge',()=>{
   const a=buildCumulus(18),b=buildCumulus(18),c=buildCumulus(19);
   expect(a.length).toBe(grid.reduce((x,y)=>x*y,1));expect(a).toEqual(b);expect(a).not.toEqual(c);
   expect(a.some(v=>v>180)).toBe(true);expect(a[0]).toBe(0);
   expect(createCumulusLayer({seed:19})).toMatchObject({form:'cumulus',seed:19});
 });
 it('opens through existing catalog/schema, leaves default intact, and uses the authored world clock',async()=>{
   expect(DEFAULT_ENVIRONMENT.id).toBe('woodland-workshop');
   expect(parseSceneProject({schema:'agentscape.scene-project',schemaVersion:1,name:'Cloudscape',environment:{type:'builtin',id:'cloudland-workshop'},objects:[]}).environment.id).toBe('cloudland-workshop');
   const factory=await findProjectEnvironment('cloudland-workshop').load();
   const env=factory({loadAssets:false});try{
     expect(env.id).toBe('cloudland-workshop');
     expect(env.colliders.length).toBeGreaterThan(0);
     const state={weather:'clear',daylight:1,cloudSeed:42,wind:[1,0,0]};
     env.applyTimelineEnvironment(state,120);
     expect(env.rendering.volumetricClouds).toMatchObject({form:'cumulus',seed:42,offset:[-.5,-0,-0]});
     env.applyTimelineEnvironment(state,0);
     expect(env.rendering.volumetricClouds.offset[0]).toBeCloseTo(0);
     env.applyTimelineEnvironment({weather:'clear',daylight:1});
     expect(env.rendering.volumetricClouds.seed).toBe(18);
   } finally{env.dispose();}
 });
 it('keeps seed discrete and bounds input without changing older timeline payloads',()=>{
   const a={weather:'clear',daylight:1},b={...a,cloudSeed:42};
   expect(timelineEnvironmentSchema.parse(a)).toEqual(a);
   expect(timelineEnvironmentSchema.safeParse({...a,cloudSeed:-1}).success).toBe(false);
   const track={kind:'environment',interpolation:'linear',keyframes:[{tick:0,value:a},{tick:10,value:b}]};
   expect(sampleKeyframe(track,9)).toEqual(a);expect(sampleKeyframe(track,10)).toEqual(b);
 });
 it('round-trips the actual cloud environment through the existing portable scene API',async()=>{
   const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Clouds',environment:{type:'builtin',id:'cloudland-workshop'},objects:[]};
   const a=await openScene({project});let b;
   try{
     await a.keyframes({operation:'replace',tracks:[{kind:'environment',id:'sky',keyframes:[
       {tick:0,value:{weather:'clear',daylight:1,cloudSeed:18}},
       {tick:60,value:{weather:'clear',daylight:1,cloudSeed:25}}
     ]}]});
     await a.keyframes({operation:'seek',tick:60});
     b=await openScenePackage((await a.save()).value);
     expect((await b.keyframes({operation:'status'})).value.environment.cloudSeed).toBe(25);
     await b.keyframes({operation:'seek',tick:0});
     expect((await b.keyframes({operation:'status'})).value.environment.cloudSeed).toBe(18);
   }finally{b?.close();a.close();}
 },30000);

});
