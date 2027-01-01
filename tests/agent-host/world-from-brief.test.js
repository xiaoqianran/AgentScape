import {it,expect} from 'vitest';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {shadowTheatreCandidate} from '../../examples/evolution/shadowTheatre.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {canonicalizeExhibit,proposeWorldFromBrief,openApprovedWorld} from '../../apps/agent-host/WorldFromBrief.mjs';


const fixed=(id,position,size=[.4,.5,.4])=>({id,position,asset:{
  schema:'agentscape.mechanical-draft',schemaVersion:1,name:id,type:id,motions:[],
  components:[{id:'shape',shape:'box',position:[0,size[1]/2,0],size,color:'#cc8855'}]}});
function fixture(){
  const c=structuredClone(shadowTheatreCandidate);
  c.world.environment.id='blank-world';c.world.models[0].id='device';c.world.models[0].position=[-2,0,4];
  c.recipe.slots=['device'];c.recipe.steps[0].slot='device';
  c.recipe.steps.push({...c.recipe.steps[0],name:'close'});
  c.world.models.unshift(fixed('left_sign',[-3,0,5]),fixed('right_sign',[3,0,5]));
  return c;
}
const options=c=>({maxAttempts:1,provider:{kind:'synthetic',id:'world_fixture',propose:()=>c}});
const state={energy:80,enjoyment:30,profile:{curiosity:95},history:[]};
const waiter=scene=>async({job})=>{
  for(let t=0;t<2400;t++){
    if(scene.getJob(job.id).status!=='running')return;
    scene.step();if(t%12===0)await yieldTurn();else await Promise.resolve();
  }
  throw Error('TEST_STEP_LIMIT');
};
it('uses two independent scenes and a third resident, with portable content but no portable authority',async()=>{
  installHeadlessAssetIO();
  const r=await proposeWorldFromBrief('A paper theatre, signs either side',options(fixture()));
  expect(r.status,JSON.stringify(r.attempts)).toBe('awaiting-approval');expect(r.report.provenance.provider.kind).toBe('synthetic');
  expect(r.report.trials.map(t=>t.passed)).toEqual([true,true]);
  let grant=false;
  const opts={expectedDigest:r.report.digest,authorize:()=>true,allowUse:()=>grant};
  await expect(openApprovedWorld(structuredClone(r.report),opts)).rejects.toThrow('PROOF_REQUIRED');
  await expect(openApprovedWorld(r.report,{...opts,authorize:()=>false})).rejects.toThrow('APPROVAL_DENIED');
  await expect(openApprovedWorld(r.report,{...opts,expectedDigest:'wrong'})).rejects.toThrow('DIGEST_MISMATCH');
  const approved=await openApprovedWorld(r.report,opts),{scene,bundle}=approved;
  let reopened,blocked;
  try {
    await expect(approved.reopen(bundle)).rejects.toThrow('REBIND_DENIED');
    await expect(approved.reopen({...bundle,lock:{content:'unrelated'}},()=>true)).rejects.toThrow('REBIND_DENIED');
    expect(bundle.project.environment.id).toBe('blank-world');expect(bundle.project.objects).toHaveLength(4);
    const peer=await approved.reopen(bundle,()=>grant);reopened=peer.scene;
    expect(peer.rank(state,0)).toEqual([]);
    grant=true;
    const [offer]=peer.rank(state,0);
    expect(offer?.approach).toBe(true);expect(offer.action).not.toContain(':device:');
    const use=await peer.execute(offer.action,waiter(reopened));
    expect(use,JSON.stringify(use)).toMatchObject({verified:true});
    expect(use.jobs).toHaveLength(2);
    expect(use.jobs.every(id=>reopened.getJob(id).result.outcome.physicsVerified)).toBe(true);
    const jam=await approved.reopen(bundle,()=>true);blocked=jam.scene;
    // A fixed stop above the moving card stalls the physical joint, not a mocked denial.
    await blocked.addModel(fixed('stop',[-2,1.005,4],[.26,.10,.13]));
    const attempt=await jam.execute(jam.rank(state,0)[0].action,waiter(blocked));
    expect(attempt).toMatchObject({verified:false,stepReason:'STALL'});
    grant=false;
    expect(await peer.execute(offer.action,waiter(reopened))).toMatchObject({verified:false});
  }finally{blocked?.close();reopened?.close();scene.close();}
},60000);
it('only folds an inert identity wrapper without changing geometry or joint frames',async()=>{
  const base=fixture(),wrapped=structuredClone(base),a=wrapped.world.models[2].asset;
  a.components.forEach(c=>{if(!c.parent)c.parent='inertRoot';});
  a.components.unshift({id:'inertRoot',shape:'group',parent:null,position:[0,0,0],size:[1,1,1],color:'#aaaaaa',collision:false});
  const audit=[];expect(await canonicalizeExhibit(structuredClone(wrapped),audit)).toEqual(base);
  expect(audit[0].before).not.toBe(audit[0].after);
  for(const change of [{collision:true},{position:[0,.01,0]},{script:'bad'}]){
    const bad=structuredClone(wrapped);Object.assign(bad.world.models[2].asset.components[0],change);
    const trace=[];expect(await canonicalizeExhibit(bad,trace)).toEqual(bad);expect(trace[0].removed).toEqual([]);
    expect((await proposeWorldFromBrief('Unsafe root',options(bad))).status).toBe('rejected');
  }
});

it('rejects a single prefab and denies unmapped recipe and environment before installation',async()=>{
  const c=fixture();c.world.models=c.world.models.slice(-1);
  expect((await proposeWorldFromBrief('Fake populated world',options(c))).status).toBe('rejected');
  c.world.models=fixture().world.models;c.world.models.at(-1).purposes[0].recipe='other';
  expect((await proposeWorldFromBrief('Invalid purpose',options(c))).status).toBe('rejected');
  const overlap=fixture();overlap.world.models[1].position=overlap.world.models[0].position;
  expect((await proposeWorldFromBrief('Overlapping model',options(overlap))).status).toBe('rejected');
  const wrongEnv=fixture();wrongEnv.world.environment.id='monument-hall';
  expect((await proposeWorldFromBrief('An existing furnished scene',options(wrongEnv))).status).toBe('rejected');
});

it('feeds exact candidate schema path and actual collider overlap to the same model conversation before admission',async()=>{
  installHeadlessAssetIO();
  const good=fixture(),bad=structuredClone(good),overlap=structuredClone(good);
  bad.world.models[0].asset.components[0].size[0]='0.4';
  overlap.world.models[1].position=overlap.world.models[0].position;
  const drafts=[bad,overlap,good],calls=[];
  const r=await proposeWorldFromBrief('Create an original stage exhibit with two separate signs', {
    configuration:{baseUrl:'https://example.invalid/v1',apiKey:'fixture-secret',modelId:'offline-fixture'},
    maxAttempts:3,maxTokens:4096,
    request:async(_url,{body})=>{
      const request=JSON.parse(body),n=calls.length;calls.push(request);
      if(n){
        expect(request.messages.at(-2).content).toBe(JSON.stringify(drafts[n-1]));
        const {feedback}=JSON.parse(request.messages.at(-1).content);
        expect(JSON.stringify(feedback)).not.toMatch(/"criteria"|"cases"/);
        if(n===1)expect(feedback.issues).toEqual(expect.arrayContaining([
          expect.objectContaining({path:'world.models.0.asset.components.0.size.0'})
        ]));
        if(n===2){
          const hit=feedback.issues.find(i=>i.reason==='SKILL_TRIAL_LAYOUT_PENETRATION');
          expect([hit.object,hit.other].sort()).toEqual(['left_sign','right_sign']);
          expect(hit.depthM).toBeGreaterThan(.3);expect(hit.toleranceM).toBe(.005);
        }
      }
      return Response.json({choices:[{message:{content:JSON.stringify(drafts[n])}}]});
    }
  });
  expect(calls).toHaveLength(3);
  expect(r.attempts.map(a=>a.status)).toEqual(['rejected','rejected','awaiting-approval']);
  expect(r.report.trials.map(t=>t.passed)).toEqual([true,true]);
  expect(r.report.candidate.world.models).toEqual(expect.arrayContaining([expect.objectContaining({id:'left_sign',position:good.world.models[0].position})]));
  await expect(openApprovedWorld(r.report,{expectedDigest:r.report.digest,authorize:()=>false,allowUse:()=>true})).rejects.toThrow('APPROVAL_DENIED');
},60000);
