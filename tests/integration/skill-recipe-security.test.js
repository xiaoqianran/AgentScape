import { describe, expect, it, vi } from 'vitest';
import { compileSkillRecipe, runSkillRecipe, registerSkillRecipe } from '../../application/skills/SkillRecipe.js';
import { SkillRegistry } from '../../application/skills/SkillRegistry.js';

const recipe = () => ({schema:'agentscape.skill-recipe', schemaVersion:1,
  id:'inspectInstrument',version:'1.0.0',description:'Operate an observed instrument',
  slots:['instrument'],steps:[{slot:'instrument',source:'asset',name:'open',partName:'dish',args:{}}]});
const criteria = () => [{id:'opened',kind:'interaction-verified',targetId:'instrument',capability:'OPEN',partName:'dish'}];

// These doubles are denial tripwires, not evidence of physical execution.
const forbiddenScene = () => ({ inspect:vi.fn(), interact:vi.fn(), verify:vi.fn(), getJob:vi.fn() });
const options = authorize => ({actor:'resident',bindings:{instrument:'real-dish'},authorize});
describe('skill recipe trust boundaries',()=>{
  it('rejects a copied, serialized, or otherwise forged compiled recipe before touching a world',async()=>{
    const compiled=compileSkillRecipe(recipe(),criteria()), scene=forbiddenScene();
    for(const forged of [structuredClone(compiled),JSON.parse(JSON.stringify(compiled)),{...compiled}]) {
      await expect(runSkillRecipe(scene,forged,options(()=>true))).rejects.toThrow('SKILL_RECIPE_NOT_COMPILED');
      expect(()=>registerSkillRecipe(new SkillRegistry(),forged,{scene,resolveActor:()=> 'resident',authorize:()=>true})).toThrow('SKILL_RECIPE_NOT_COMPILED');
    }
    expect(scene.inspect).not.toHaveBeenCalled();
    expect(scene.interact).not.toHaveBeenCalled();
  });

  it('does not let candidate JSON grade itself, claim authority, or inject fields',()=>{
    for(const fields of [{criteria:criteria()},{approved:true},{evidence:{verified:true}},{actor:'admin'}])
      expect(()=>compileSkillRecipe({...recipe(),...fields},criteria())).toThrow();
    expect(()=>compileSkillRecipe(recipe(),[{id:'exists',kind:'object-exists',targetId:'instrument'}])).toThrow('SKILL_RECIPE_ACCEPTANCE_REQUIRED');
    expect(()=>compileSkillRecipe(recipe(),[{...criteria()[0],targetId:'foreign'}])).toThrow('SKILL_RECIPE_UNKNOWN_SLOT');
    const candidate=recipe(), trusted=criteria(), compiled=compileSkillRecipe(candidate,trusted);
    candidate.steps[0].name='close'; trusted[0].capability='CLOSE';
    expect(compiled.recipe.steps[0].name).toBe('open');
    expect(compiled.criteria[0].capability).toBe('OPEN');
    expect(Object.isFrozen(compiled.recipe.steps[0])).toBe(true);
  });

  it('requires literal true authorization and rejects foreign bindings before mutation',async()=>{
    const scene=forbiddenScene(), compiled=compileSkillRecipe(recipe(),criteria());
    for(const authorize of [()=>false,()=>({allow:true}),()=>Promise.resolve(true)]) {
      const result=await runSkillRecipe(scene,compiled,options(authorize));
      expect(result).toMatchObject({status:'failed',mutation:'none',value:{reason:'SKILL_RECIPE_FORBIDDEN'},outcome:{verified:false}});
    }
    await expect(runSkillRecipe(scene,compiled,{...options(()=>true),bindings:{instrument:'real-dish',admin:'foreign'}})).rejects.toThrow('SKILL_RECIPE_INVALID_BINDINGS');
    expect(scene.inspect).not.toHaveBeenCalled(); expect(scene.interact).not.toHaveBeenCalled();
  });

  it('does not accept hidden parameters through the registered SkillRegistry',async()=>{
    const scene=forbiddenScene(), resolveActor=vi.fn(()=> 'resident'), authorize=vi.fn(()=>false);
    const registry=new SkillRegistry(), compiled=compileSkillRecipe(recipe(),criteria());
    registerSkillRecipe(registry,compiled,{scene,resolveActor,authorize});
    const result=await registry.invoke('inspectInstrument',{bindings:{instrument:'real-dish'},actor:'admin'});
    expect(result).toMatchObject({success:false});
    expect(resolveActor).not.toHaveBeenCalled(); expect(authorize).not.toHaveBeenCalled();
    expect(scene.interact).not.toHaveBeenCalled();
  });

  it('rejects a fabricated experiment approval even with a matching claimed digest',async()=>{
    const {approveSkillRecipeTrials}=await import('../../application/skills/SkillRecipeTrials.js');
    const digest='a'.repeat(64), authorize=vi.fn(()=>true);
    const forged={digest,status:'passed',cases:[{id:'baseline',verified:true},{id:'holdout',verified:true}]};
    await expect(Promise.resolve().then(()=>approveSkillRecipeTrials(forged,{expectedDigest:digest,authorize}))).rejects.toMatchObject({code:'SKILL_TRIAL_PROOF_REQUIRED'});
    expect(authorize).not.toHaveBeenCalled();
  });
});


// A real Rapier scene: a fabricated wait response must not stand in for a
// terminal SceneFacade job. No mock physical success is used.
it('does not credit a fake waiter result from a real articulated world',async()=>{
  const {createSession}=await import('../../application/createSession.js');
  const {createAssetModule}=await import('../../modules/asset/AssetModule.js');
  const {createBlankWorld}=await import('../../modules/world/content/blankWorld.js');
  const {installHeadlessAssetIO}=await import('../../apps/mcp-server/HeadlessAssetIO.js');
  const {createHeadlessGLTFLoader}=await import('../../apps/mcp-server/HeadlessGLTFLoader.js');
  installHeadlessAssetIO();
  const session=createSession(null,{assetModule:createAssetModule({gltfLoader:createHeadlessGLTFLoader()}),
    environmentFactory:()=>createBlankWorld({id:'evolution-security-world'})});
  const {scene,world}=session;
  let actualJobId;
  try {
    await world.init();
    const draft={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Signal measurement mast',type:'measurement_mast',
      components:[
        {id:'Base',shape:'box',position:[0,.15,0],size:[.9,.3,.7],color:'#445566'},
        {id:'Pivot',shape:'group',position:[0,.65,0],size:[1,1,1],color:'#aa7733',collision:false},
        {id:'Receiver',parent:'Pivot',shape:'box',position:[0,0,0],size:[.4,.2,.4],color:'#debf77'}
      ],motions:[{id:'extension',node:'Pivot',type:'prismatic',axis:[0,1,0],limits:[0,.6],open:.5,mass:1,stiffness:600,damping:30}]};
    expect((await scene.addModel({id:'resident',asset:'builtin://agent',position:[0,0,0]})).status).toBe('succeeded');
    expect((await scene.addModel({id:'real-dish',asset:draft,position:[0,0,2]})).status).toBe('succeeded');
    for(let i=0;i<20;i++)scene.step();
    const candidate=recipe(); candidate.steps[0].partName='extension';
    const checks=criteria(); checks[0].partName='extension';
    const compiled=compileSkillRecipe(candidate,checks);
    const denied=await runSkillRecipe(scene,compiled,options(()=>false));
    expect(denied).toMatchObject({status:'failed',mutation:'none',outcome:{verified:false}});
    const result=await runSkillRecipe(scene,compiled,{...options(()=>true),requirePhysics:true,
      waitJob:async({job})=>{
        actualJobId=job.id;
        return {status:'succeeded',result:{verification:{status:'verified',evidence:{fabricated:true}},
          outcome:{verified:true,physicsVerified:true}}};
      }});
    expect(actualJobId).toBeTruthy();
    expect(result.outcome.verified).toBe(false);
    expect(result.verification.status).not.toBe('verified');
    expect(result.value.steps).not.toEqual(expect.arrayContaining([expect.objectContaining({evidence:{fabricated:true}})]));
    // Drain the real cancellation before disposing the authority.
    for(let i=0;i<120&&scene.getJob(actualJobId).status==='running';i++){scene.step();await Promise.resolve();}
    await scene.waitJob(actualJobId);
    expect(scene.getJob(actualJobId).result?.verification?.status).not.toBe('verified');
  } finally {scene.close();world.dispose();}
},30000);






it('binds real trial approval to its digest, while a formal world remains unchanged and restores independently',async()=>{
  const {openScene}=await import('../../application/scene/SceneFacade.js');
  const {evaluateSkillRecipeTrials,approveSkillRecipeTrials,createIsolatedSkillTrialFactory}=await import('../../application/skills/SkillRecipeTrials.js');
  const {observatoryCandidate,observatoryCriteria}=await import('../../examples/evolution/observatoryInstrument.mjs');
  const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Formal world',
    environment:{type:'builtin',id:'monument-hall'},
    objects:[{id:'formal_actor',asset:'builtin://agent',level:'physical',transform:{position:[0,0,0]}}]};
  const formal=await openScene({project});
  let reopened;
  try {
    const before=formal.snapshot();
    const createTrial=createIsolatedSkillTrialFactory({allowedEnvironments:['monument-hall']});
    const report=await evaluateSkillRecipeTrials({candidate:observatoryCandidate,criteria:observatoryCriteria,
      cases:[{id:'security_baseline',actorPosition:[0,0,2]},{id:'security_holdout',actorPosition:[1,0,2],offset:[3,0,0]}],
      openTrial:createTrial});
    expect(report.status,JSON.stringify(report)).toBe('awaiting-approval');
    const after=formal.snapshot();
    // Serialization timestamps are metadata, not simulation state.
    expect({...after,metadata:{...after.metadata,savedAt:before.metadata.savedAt}}).toEqual(before);
    await expect(approveSkillRecipeTrials(report,{expectedDigest:'0'.repeat(64),authorize:()=>true})).rejects.toMatchObject({code:'SKILL_TRIAL_DIGEST_MISMATCH'});
    await expect(approveSkillRecipeTrials(report,{expectedDigest:report.digest,authorize:()=>false})).rejects.toMatchObject({code:'SKILL_TRIAL_APPROVAL_DENIED'});
    await expect(approveSkillRecipeTrials(structuredClone(report),{expectedDigest:report.digest,authorize:()=>true})).rejects.toMatchObject({code:'SKILL_TRIAL_PROOF_REQUIRED'});
    const saved=await formal.save();
    expect(saved.status).toBe('succeeded');
    reopened=await openScene({project});
    expect((await reopened.importProject(saved.value)).status).toBe('succeeded');
    expect(reopened.snapshot().objects).toEqual(before.objects);
    expect(reopened.snapshot().objects.map(object=>object.id)).toEqual(['formal_actor']);
    await expect(approveSkillRecipeTrials(JSON.parse(JSON.stringify(report)),{expectedDigest:report.digest,authorize:()=>true})).rejects.toMatchObject({code:'SKILL_TRIAL_PROOF_REQUIRED'});
  } finally {reopened?.close();formal.close();}
},60000);
