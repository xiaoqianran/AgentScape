import {beforeAll,it,expect} from 'vitest';
import {readFile} from 'node:fs/promises';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {compileProcessBlueprint,proposeProcessWorld} from '../../apps/agent-host/ProcessBlueprint.mjs';
import {evaluateSkillRecipeTrials,createIsolatedSkillTrialFactory} from '../../application/skills/SkillRecipeTrials.js';

const source=JSON.parse(await readFile(new URL('../../examples/evolution/dew-workshop.json',import.meta.url),'utf8'));
beforeAll(installHeadlessAssetIO);
const compact=()=>{
  const data=structuredClone(source),o=data.objects.find(x=>x.id==='beacon');
  o.at=[-3.8,5.3]; // 0.9m centres, 0.25m actual horizontal collider clearance.
  return data;
};
const originalNames={reed:'温控阀',pearl:'object_1',linen:'基床',cistern:'储水罐',beacon:'航标'};
function chinese(data){
  for(const o of data.objects)o.id=originalNames[o.id];
  for(const l of data.links){
    for(const k of ['control','bed','reservoir'])if(l[k])l[k]=originalNames[l[k]];
    l.skill=l.kind==='heat'?'开启热源':'开启补湿';
  }
  return data;
}
const config={baseUrl:'http://127.0.0.1:9',apiKey:'fixture-private-key',modelId:'offline-model',jsonOutput:true};
const response=(content,total)=>new Response(JSON.stringify({
  choices:[{finish_reason:'stop',message:{content}}],usage:{total_tokens:total}}));
it('preserves Unicode references exactly, maps safe IDs without collisions, and never clamps geometry',()=>{
  const data=chinese(compact());
  data.objects[0].height=1.13;
  const result=compileProcessBlueprint(data);
  const symbols=new Map(result.symbols.objects);
  expect(symbols.get('温控阀')).not.toBe('object_1');
  expect(symbols.get('object_1')).toBe('object_1');
  expect(result.world.models.map(m=>m.position)).toEqual(data.objects.map(o=>[o.at[0],0,o.at[1]]));
  expect(result.world.models[0].asset.components[0].size[1]).toBe(1.13);
  expect(result.recipes.map(r=>r.id).every(s=>/^[A-Za-z][A-Za-z0-9_-]+$/.test(s))).toBe(true);
  data.links[1].control+=' ';
  expect(()=>compileProcessBlueprint(data)).toThrow('PROCESS_TOPOLOGY_INVALID');
});

it('repairs actual previous assistant content after malformed JSON and measured collision in the same conversation',async()=>{
  const good=chinese(compact()),bad=structuredClone(good);
  bad.objects.at(-1).at=[...bad.objects[3].at]; // fixed/fixed penetration 0.65m
  const outputs=['{"not-json":',JSON.stringify(bad),JSON.stringify(good)];
  let index=0;const rounds=[];
  const report=await proposeProcessWorld('原创植物复温补湿设施',{configuration:config,
    request:async(_url,{body})=>{
      const request=JSON.parse(body),n=index++;
      expect(request.max_tokens).toBe(2200);
      expect(body).not.toContain(config.apiKey);
      expect(request.messages).toHaveLength(2+n*2);
      if(n){
        expect(request.messages.at(-2)).toEqual({role:'assistant',content:outputs[n-1]});
        const {feedback}=JSON.parse(request.messages.at(-1).content);
        expect(request.messages[1].content).toBe(JSON.stringify({brief:'原创植物复温补湿设施',feedback:null}));
        expect(JSON.stringify(feedback)).not.toMatch(/"criteria"|"case"|"bedC"/);
        if(n===1)expect(feedback.reasons).toContain('TASK_COMPILER_RESPONSE_INVALID');
        if(n===2){
          const collision=feedback.issues.find(x=>x.reason==='SKILL_TRIAL_LAYOUT_PENETRATION');
          expect([collision.object,collision.other].sort()).toEqual(['储水罐','航标'].sort());
          expect(collision.depthM).toBeCloseTo(.65,5);
          expect(collision.toleranceM).toBe(.005);
        }
      }
      return response(outputs[n],(n+1)*111);
    },
    onRound:r=>rounds.push(r)});
  expect(report.status,JSON.stringify(report.attempts)).toBe('awaiting-approval');
  expect(report.integrated.goal.verified).toBe(true);
  expect(report.integrated.trace.filter(x=>x.verified).length).toBe(2);
  expect(report.integrated.jobs.map(j=>j.result.outcome.physicsVerified)).toEqual([true,true]);
  expect(report.usage).toMatchObject({calls:3,measuredCalls:3,totalTokens:666,maxOutputTokensPerCall:2200});
  expect(rounds.map(r=>r.completion.content)).toEqual(outputs);
  expect(rounds.every(r=>r.rawDigest&&r.messages.length>=2)).toBe(true);
  expect(rounds[0].candidate).toBeNull();
},60000);

const trial=async(world,recipe)=>evaluateSkillRecipeTrials({
  candidate:{schema:'agentscape.skill-candidate',schemaVersion:1,world,recipe},
  criteria:[{id:'moved',kind:'interaction-verified',targetId:recipe.slots[0],partName:'stroke',capability:'OPEN',source:'physical-articulation'}],
  cases:[{id:'normal'},{id:'translated',offset:[.8,0,-.35],actorPosition:[-.5,0,-.5]}],
  openTrial:createIsolatedSkillTrialFactory({allowedEnvironments:['blank-world'],verifyLayout:true,actorQuaternion:[0,1,0,0]})
});
it('keeps contact tolerance but rejects actual ground and actor penetration',async()=>{
  const base=compileProcessBlueprint(compact());
  const variant=(x,y,z)=>{
    const world=structuredClone(base.world);
    world.models.find(m=>m.id==='beacon').position=[x,y,z];return world;
  };
  const recipe=base.recipes[0];
  const shallow=await trial(variant(-3.8,-.003,5.3),recipe);
  expect(shallow.status).toBe('awaiting-approval');
  const deep=await trial(variant(-3.8,-.02,5.3),recipe);
  expect(deep.status).toBe('rejected');
  expect(deep.trials[0].layout.some(x=>x.object==='beacon'&&x.other==='$environment'&&x.depthM>.019)).toBe(true);
  const actor=await trial(variant(0,0,0),recipe);
  expect(actor.status).toBe('rejected');
  expect(actor.trials[0].layout.some(x=>[x.object,x.other].includes('visitor'))).toBe(true);
},60000);

it('keeps real action rejection for a closed, inaccessible world rather than waving through valid collision-free geometry',async()=>{
  const base=compileProcessBlueprint(source),world=structuredClone(base.world),recipe=base.recipes.find(x=>x.slots[0]==='reed');
  const [x,,z]=world.models.find(m=>m.id==='reed').position;
  const wall=(id,px,pz,w,d)=>({id,position:[px,0,pz],level:'physical',asset:{
    schema:'agentscape.mechanical-draft',schemaVersion:1,name:id,type:id,
    components:[{id:'wall',shape:'box',position:[0,1.2,0],size:[w,2.4,d],color:'#aabbee'}],motions:[]}});
  world.models.push(wall('north',x,z+1.3,2.8,.2),wall('south',x,z-1.3,2.8,.2),
    wall('east',x+1.3,z,.2,2.4),wall('west',x-1.3,z,.2,2.4));
  const report=await trial(world,recipe);
  expect(report.status).toBe('rejected');
  expect(report.trials.every(t=>!t.passed&&t.reason!=='SKILL_TRIAL_LAYOUT_PENETRATION'),JSON.stringify(report.trials)).toBe(true);
},60000);

it('does not retry a transport denial or a request outside the host budget',async()=>{
  let calls=0;const traces=[];
  const report=await proposeProcessWorld('request',{configuration:config,request:async()=>{calls++;return new Response('',{status:401});},onRound:r=>traces.push(r)});
  expect(calls).toBe(1);
  expect(report.status).toBe('provider-failed');
  expect(report.usage.totalTokens).toBeNull();
  expect(traces[0].completion).toBeNull();
  await expect(proposeProcessWorld('request',{configuration:config,maxAttempts:4})).rejects.toThrow('EVOLUTION_BUDGET_INVALID');
});

it('a credential appearing in model text is never saved into the owner archive or fed to the next round',async()=>{
  let calls=0;const traces=[];
  const report=await proposeProcessWorld('request',{configuration:config,
    request:async()=>{calls++;return response(JSON.stringify({key:config.apiKey}),17);},onRound:r=>traces.push(r)});
  expect(calls).toBe(1);
  expect(report).toMatchObject({status:'provider-failed',reason:'TASK_COMPILER_RESPONSE_CREDENTIAL',usage:{calls:1,totalTokens:17}});
  expect(traces[0].completion).toMatchObject({content:null,contentRedacted:true});
  expect(JSON.stringify(traces)).not.toContain(config.apiKey);
});
