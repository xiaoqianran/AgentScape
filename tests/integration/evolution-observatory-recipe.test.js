import { it, expect } from 'vitest';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import { createSession } from '../../application/createSession.js';
import { createAssetModule } from '../../modules/asset/AssetModule.js';
import { createBlankWorld } from '../../modules/world/content/blankWorld.js';
import { installHeadlessAssetIO } from '../../apps/mcp-server/HeadlessAssetIO.js';
import { createHeadlessGLTFLoader } from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import { compileSkillRecipe, runSkillRecipe } from '../../application/skills/SkillRecipe.js';
import { observatoryDraft, observatoryRecipe, observatoryCriteria, observatoryCases } from '../../examples/evolution/observatoryInstrument.mjs';

it('runs the same discovered observation skill on two independently constructed stations',async()=>{
  installHeadlessAssetIO();
  const compiled=compileSkillRecipe(observatoryRecipe,observatoryCriteria);
  for(const trial of observatoryCases) {
    const assets=createAssetModule({gltfLoader:createHeadlessGLTFLoader()});
    const session=createSession(null,{assetModule:assets,environmentFactory:()=>createBlankWorld({id:trial.id})});
    const {world,scene}=session;
    await world.init();
    try {
      const actor='resident-'+trial.id, target='observatory-'+trial.id;
      await scene.addModel({id:actor,asset:'builtin://agent',position:trial.actorPosition});
      await scene.addModel({id:target,asset:observatoryDraft,position:[trial.offset[0],0,trial.offset[2]+5]});
      for(let i=0;i<30;i++)scene.step();
      const waitJob=async ({scene,job})=>{
        for(let i=0;i<2700&&scene.getJob(job.id).status==='running';i++) {
          scene.step();
          if(i%12===0)await yieldToEventLoop();else await Promise.resolve();
        }
        expect(scene.getJob(job.id).status).not.toBe('running');
      };
      const result=await runSkillRecipe(scene,compiled,{
        actor,bindings:{instrument:target},
        authorize:request=>request.actor===actor&&request.target===target,
        waitJob,requirePhysics:true
      });
      expect(result.status,JSON.stringify(result.value.steps.map(s=>({name:s.name,status:s.status,diagnostics:s.diagnostics,coordinate:s.evidence?.coordinate})))).toBe('succeeded');
      expect(result.value.steps.map(s=>s.evidence.coordinate)).toEqual([expect.any(Number),expect.any(Number)]);
      expect(result.value.steps[0].evidence.coordinate).toBeGreaterThan(1.30);
      expect(Math.abs(result.value.steps[1].evidence.coordinate)).toBeLessThan(.03);
      expect(result.value.checks[0].evidence.commandId).toBe(result.value.steps[1].jobId);
      expect(result.outcome).toMatchObject({verified:true,physicsVerified:true});
    } finally {scene.close();world.dispose();}
  }
},60000);
