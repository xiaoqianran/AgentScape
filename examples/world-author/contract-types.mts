import {compileSkillRecipe,inspectSkillRecipeCriteria,runSkillRecipe,
  type MechanicalDraft,type SceneHandle,type SkillRecipeDocument,type SkillRecipeCriterion,type SkillRecipeResult} from 'agentscape3d-engine';
const ledge:NonNullable<MechanicalDraft['surfaces']>[number]={id:'top',localPosition:[0,.1,0],size:[1,1]};
const support={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Fixed ledge',type:'ledge',body:'fixed',
  components:[{id:'base',parent:null,shape:'box',position:[0,0,0],size:[1,.2,1],color:'#abcdef',collision:true}],
  motions:[],surfaces:[ledge]} satisfies MechanicalDraft;
// @ts-expect-error A support size is a plane's two dimensions.
const bad:typeof ledge={...ledge,size:[1,1,1]};
void [support,bad];
declare const scene:SceneHandle;
const recipe:SkillRecipeDocument={schema:'agentscape.skill-recipe',schemaVersion:1,id:'open_window',version:'1.0.0',description:'Open the shade',
  slots:['device'],steps:[{slot:'device',source:'asset',name:'open',partName:'shade'}]};
const criteria:readonly SkillRecipeCriterion[]=[{id:'opened',kind:'interaction-verified',targetId:'device',capability:'OPEN',source:'physical-articulation',partName:'shade'}];
const compiled=compileSkillRecipe(recipe,criteria);
const bindings={device:'physical_shade'};
const verified:boolean=inspectSkillRecipeCriteria(scene,compiled,bindings).value.checks[0].verified;
void verified;
async function exercise(){
  const result:SkillRecipeResult=await runSkillRecipe(scene,compiled,{actor:'resident',bindings,requirePhysics:true,
    authorize:({actor,target,request})=>actor==='resident'&&target==='physical_shade'&&(!request||request.source==='asset'),
    checkAvailability:({target,request})=>target==='physical_shade'&&request.name==='open',
    waitJob:async({scene,job,signal})=>{
      signal?.throwIfAborted();if(scene.getJob(job.id).status==='running')scene.step();
    }});
  const physical:boolean=result.outcome.physicsVerified;void physical;
  // @ts-expect-error No grant is inferred from installed content.
  await runSkillRecipe(scene,compiled,{actor:'resident',bindings});
  // @ts-expect-error The trusted optional condition is synchronous, not a delayed permission.
  await runSkillRecipe(scene,compiled,{actor:'resident',bindings,authorize:()=>true,checkAvailability:async()=>true});
  // @ts-expect-error Plain JSON cannot substitute for the opaque compiled recipe.
  await runSkillRecipe(scene,{recipe,criteria},{actor:'resident',bindings,authorize:()=>true});
  // @ts-expect-error Arbitrary host project actions are not recipe sources.
  compileSkillRecipe({...recipe,steps:[{slot:'device',source:'project',name:'executeCode'}]},criteria);
}
void exercise;
