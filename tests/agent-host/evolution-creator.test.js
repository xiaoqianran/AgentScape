import { it, expect } from 'vitest';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import { createSession } from '../../application/createSession.js';
import { createAssetModule } from '../../modules/asset/AssetModule.js';
import { createBlankWorld } from '../../modules/world/content/blankWorld.js';
import { installHeadlessAssetIO } from '../../apps/mcp-server/HeadlessAssetIO.js';
import { createHeadlessGLTFLoader } from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import { createEvolutionCreator } from '../../apps/agent-host/EvolutionCreator.js';
import { createIsolatedSkillTrialFactory, approveSkillRecipeTrials } from '../../application/skills/SkillRecipeTrials.js';
import { observatoryCandidate,observatoryCriteria,observatoryCases,observatoryDraft } from '../../examples/evolution/observatoryInstrument.mjs';

const lock={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Commissioning stop',type:'commissioning_stop',
  components:[
    {id:'Stem',shape:'box',parent:null,position:[.39,.57,-.92],size:[.14,1.14,.14],color:'#66727a',collision:true},
    {id:'Stop',shape:'box',parent:null,position:[.39,1.15,-.62],size:[.18,.15,.60],color:'#a44c47',collision:true}
  ],motions:[]};

it('turns a real blocked-world job into bounded proposal feedback and a separately reviewable candidate',async()=>{
  installHeadlessAssetIO();
  const assets=createAssetModule({gltfLoader:createHeadlessGLTFLoader()});
  const session=createSession(null,{assetModule:assets,environmentFactory:()=>createBlankWorld({id:'creative-failure-world'})});
  const {world,scene}=session;
  await world.init();
  try {
    await scene.addModel({id:'resident',asset:'builtin://agent',position:[0,0,0]});
    await scene.addModel({id:'original_device',asset:observatoryDraft,position:[0,0,5]});
    await scene.addModel({id:'original_stop',asset:lock,position:[0,0,5]});
    const job=scene.interact({action:'invoke',actor:'resident',target:'original_device',source:'asset',name:'open',partName:'azimuth_pointer',args:{}});
    for(let i=0;i<2700&&scene.getJob(job.id).status==='running';i++){
      scene.step();
      if(i%12===0)await yieldToEventLoop();else await Promise.resolve();
    }
    const failed=await scene.waitJob(job.id);
    expect(failed.status).toBe('failed');
    expect(failed.result.value.reason).toBe('STALL');
    const state=()=>{const snapshot=scene.snapshot();delete snapshot.metadata.savedAt;return snapshot;};
    const unchanged=state();
    const rejected=structuredClone(observatoryCandidate);
    rejected.world.models.push({id:'stop',asset:lock,position:[0,0,7]});
    let calls=0;
    const creator=createEvolutionCreator({
      maxAttempts:2,
      provider:{kind:'synthetic',id:'feedback-fixture',async propose(input){
        calls++;
        // This offline provider is deliberately not represented as a model.
        expect(input.trigger).toEqual({kind:'failed-job',reason:'STALL'});
        expect(input).not.toHaveProperty('criteria');
        expect(input).not.toHaveProperty('cases');
        if(calls===1){expect(input.feedback).toBeNull();return rejected;}
        expect(input.feedback.status).toBe('rejected');
        expect(input.feedback.reasons).toContain('STALL');
        return observatoryCandidate;
      }}
    });
    const result=await creator({
      trigger:{kind:'failed-job',id:'repair-observatory',summary:'The instrument needs unobstructed angular calibration.',scene,jobId:job.id},
      capabilities:[{source:'asset',name:'open'},{source:'asset',name:'close'}],
      criteria:observatoryCriteria,cases:observatoryCases,
      openTrial:createIsolatedSkillTrialFactory({allowedEnvironments:['monument-hall']})
    });
    expect(result.status,JSON.stringify(result.attempts)).toBe('awaiting-approval');
    expect(result.attempts.map(a=>a.status)).toEqual(['rejected','awaiting-approval']);
    expect(result.usage).toEqual({calls:2,maxAttempts:2,measuredCalls:0,totalTokens:null,maxOutputTokensPerCall:null});
    expect(result.report.trials.every(t=>t.passed)).toBe(true);
    // Trial states do not move the original world or delete its blocker.
    expect(state()).toEqual(unchanged);
    await expect(approveSkillRecipeTrials(result.report,{expectedDigest:result.report.digest,authorize:()=>false})).rejects.toThrow('SKILL_TRIAL_APPROVAL_DENIED');
    const compiled=await approveSkillRecipeTrials(result.report,{expectedDigest:result.report.digest,authorize:()=>true});
    expect(compiled.recipe.id).toBe(observatoryCandidate.recipe.id);
  } finally {scene.close();world.dispose();}
},60000);



it('reuses the configured task model transport with an explicit request-token cap and measured usage',async()=>{
  installHeadlessAssetIO();
  const create=createEvolutionCreator({
    configuration:{baseUrl:'http://127.0.0.1:9',apiKey:'not-a-real-key',modelId:'offline-transport-fixture'},
    maxAttempts:1,maxTokens:2048,
    request:async(url,options)=>{
      expect(url).toBe('http://127.0.0.1:9/chat/completions');
      const body=JSON.parse(options.body);
      expect(body.max_tokens).toBe(2048);
      const input=JSON.parse(body.messages[1].content);
      expect(input).not.toHaveProperty('criteria');
      expect(input).not.toHaveProperty('cases');
      return new Response(JSON.stringify({
        choices:[{finish_reason:'stop',message:{content:JSON.stringify(observatoryCandidate)}}],
        usage:{total_tokens:321}
      }),{status:200});
    }
  });
  const result=await create({
    trigger:{kind:'user-request',id:'new-measurement-device',summary:'Construct a calibration instrument.'},
    capabilities:[{source:'asset',name:'open'},{source:'asset',name:'close'}],
    criteria:observatoryCriteria,cases:observatoryCases,
    openTrial:createIsolatedSkillTrialFactory({allowedEnvironments:['monument-hall']})
  });
  expect(result.status).toBe('awaiting-approval');
  expect(result.usage).toEqual({calls:1,maxAttempts:1,measuredCalls:1,totalTokens:321,maxOutputTokensPerCall:2048});
},60000);
