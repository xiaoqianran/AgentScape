import {describe,it,expect,vi} from 'vitest';
import {BLIND_TOOLS,projectSurface,readBinding,assertBinding,assertCheckpoint,actionCatalog,
  evaluateAction,scorePhase,stateCriteria,compareRestoration,sourceDigest,createBlindConnector}
  from '../../dev/experiments/agent/open-world-protocol.mjs';

const binding=(revision=1,runtimeId='runtime-a')=>({projectId:'world_a',projectRevision:3,runningRevision:3,runtimeId,sceneRevision:revision});
const action=name=>({name,description:'Explore',parameters:{type:'object'},available:true,verification:'project-defined',execution:'project-action'});
const observation=(revision=1,count=0)=>({schema:'agentscape.scene-observation',revision,project:{entities:[
  {id:'portal',label:'Portal',description:'An unfamiliar device',state:{count},actions:[action('activate'),action('shift'),action('return')]}
]}});
const sample=(revision=1,count=0,runtimeId='runtime-a')=>({binding:binding(revision,runtimeId),surface:projectSurface(observation(revision,count))});
function receipt({name='activate',id='job-1',before=sample(),after=sample(2,1),verified=true}={}){
  return {target:'portal',name,jobId:id,before,after,
    job:{id,status:'succeeded',result:{status:'succeeded',revision:after.binding.sceneRevision,
      verification:{status:verified?'verified':'unverified'},value:{evidenceKind:'project-defined',
        verified,targetId:'portal',action:name,before:before.surface.entities[0].state,after:after.surface.entities[0].state}}},
    checks:[{id:'state-0',kind:'state-equals',targetId:'portal',stateKey:'count',source:'project',verified:true,
      expected:after.surface.entities[0].state.count,actual:after.surface.entities[0].state.count}]};
}
describe('open-ended world experiment evidence',()=>{
  it('requires full semantic observation and does not expose creator source',()=>{
    const full=observation();full.source='private source';full.project.entities[0].sourceCode='private';
    const result=projectSurface(full);
    expect(result.entities[0]).not.toHaveProperty('sourceCode');
    expect(result).not.toHaveProperty('source');
    expect(actionCatalog(result).size).toBe(3);
    expect(()=>projectSurface({schema:'agentscape.scene-object-page',objects:[]})).toThrow('EXPERIMENT_FULL_OBSERVATION_REQUIRED');
  });
  it('uses project-owned state instead of combined provider state',()=>{
    const full=observation();full.project.entities[0].stateProviders={project:{count:9},runtime:{count:2}};
    expect(projectSurface(full).entities[0].state).toEqual({count:9});
  });
  it('rejects inactive or changed runtime bindings',()=>{
    const p={revision:1,projectBinding:binding()};
    expect(readBinding(p).runtimeId).toBe('runtime-a');
    expect(()=>readBinding({...p,projectBinding:{...binding(),runningRevision:2}})).toThrow('EXPERIMENT_ACTIVE_PROJECT_REQUIRED');
    expect(()=>assertBinding(binding(1,'runtime-b'),binding())).toThrow('EXPERIMENT_WORLD_CHANGED');
  });
  it('requires independently observed durable state, terminal receipts and exact source checks',()=>{
    const r=receipt();
    expect(evaluateAction(r)).toMatchObject({verified:true,changedKeys:['count'],physicsVerified:false});
    expect(stateCriteria(r)).toEqual([{id:'state-0',kind:'state-equals',targetId:'portal',stateKey:'count',source:'project',value:1}]);
    expect(evaluateAction(receipt({verified:false})).verified).toBe(false);
    expect(evaluateAction({...r,checks:[]}).reason).toBe('INDEPENDENT_STATE_CHECK_FAILED');
    expect(evaluateAction({...r,checks:[{...r.checks[0],source:'runtime'}]}).verified).toBe(false);
    expect(evaluateAction({...r,after:sample(3,1)}).reason).toBe('ACTION_BINDING_MISMATCH');
    expect(evaluateAction({...r,after:sample(2,9)}).reason).toBe('OBSERVED_STATE_MISMATCH');
    expect(evaluateAction(receipt({after:sample(2,0)})).reason).toBe('NO_DURABLE_SCALAR_CHANGE');
  });
  it('does not credit repeated actions or old action identities after reopen',()=>{
    const a=receipt(),duplicate=receipt({id:'job-2'}),b=receipt({name:'shift',id:'job-3'});
    expect(scorePhase([a,duplicate]).passed).toBe(false);
    expect(scorePhase([a,b]).distinctVerified).toBe(2);
    const continued=scorePhase([a,b,receipt({name:'return',id:'job-4'})],{
      minimum:1,exclude:scorePhase([a,b]).creditedActions});
    expect(continued).toMatchObject({passed:true,distinctVerified:1});
    expect(scorePhase([a,b],{minimum:1,exclude:scorePhase([a,b]).creditedActions}).passed).toBe(false);
  });
  it('requires matching project source and state but a fresh runtime on reopen',()=>{
    const before=sample(2,1),after=sample(1,1,'runtime-b');
    const hash=sourceDigest({source:'export const x=1',files:{b:'B',a:'A'}});
    expect(hash).toBe(sourceDigest({source:'export const x=1',files:{a:'A',b:'B'}}));
    expect(compareRestoration(before,after,hash,hash).passed).toBe(true);
    expect(compareRestoration(before,before,hash,hash).passed).toBe(false);
    expect(compareRestoration(before,sample(1,0,'runtime-b'),hash,hash).passed).toBe(false);
    expect(compareRestoration(before,after,hash,'different').passed).toBe(false);
  });
  it('binds save receipt to exact project/runtime/revision and integrity',()=>{
    const b=binding();
    const value={schema:'agentscape.code-project',id:b.projectId,integrity:'a'.repeat(64)};
    const r={status:'succeeded',projectId:b.projectId,runtimeId:b.runtimeId,projectRevision:b.projectRevision,revision:b.sceneRevision,value};
    expect(assertCheckpoint(r,b)).toBe(value);
    expect(()=>assertCheckpoint({...r,runtimeId:'old-runtime'},b)).toThrow('EXPERIMENT_CHECKPOINT_INVALID');
    expect(()=>assertCheckpoint({...r,value:{...value,integrity:'bad'}},b)).toThrow('EXPERIMENT_CHECKPOINT_INVALID');
  });
});

describe('blind explorer connector',()=>{
  function fixture(){
    let revision=1,count=0,job=null;
    const calls=[];
    const response=value=>({content:[{type:'text',text:JSON.stringify(value)}]});
    const connection={worldSessionId:'session-a',close:vi.fn(async()=>{}),tools:[
      ...BLIND_TOOLS,'studio_project','studio_files','scene_apply','scene_capture'
    ].map(name=>({name,description:name,execute:vi.fn(async(_id,params)=>{
      calls.push({name,params});
      if(name==='scene_observe')return response(params.limit?{revision,projectBinding:binding(revision)}:observation(revision,count));
      if(name==='scene_interact'){
        const before=sample(revision,count);count++;revision++;
        job=receipt({name:params.interaction.name,before,after:sample(revision,count)}).job;
        return response({id:job.id,status:'running'});
      }
      if(name==='scene_job')return response(job);
      if(name==='scene_verify')return response({schema:'agentscape.scene-result',operation:'verify',status:'succeeded',revision,
        verification:{status:'verified',evidence:{status:'world-accepted',checks:params.criteria.map(c=>({...c,verified:true,expected:c.value,actual:count}))}}});
      throw Error('UNEXPECTED_TOOL');
    })}))};
    return {connection,calls};
  }
  it('filters source tools, validates dynamic actions and records independent evidence',async()=>{
    const {connection,calls}=fixture(),records=[];
    const connector=createBlindConnector({connect:async()=>connection,expected:{...binding(),worldSessionId:'session-a'},records});
    const c=await connector({});
    expect(c.tools.map(t=>t.name)).toEqual(BLIND_TOOLS);
    const invoke=(name,args)=>c.tools.find(t=>t.name===name).execute('call-'+name,args);
    await expect(invoke('scene_job',{jobId:'foreign'})).rejects.toThrow('EXPERIMENT_FOREIGN_JOB');
    await expect(invoke('scene_interact',{interaction:{action:'invoke',target:'portal',name:'unknown'}})).rejects.toThrow('EXPERIMENT_ACTION_NOT_DISCOVERED');
    await invoke('scene_observe',{limit:1});
    await invoke('scene_interact',{interaction:{action:'invoke',target:'portal',name:'activate'}});
    await expect(invoke('scene_interact',{interaction:{action:'invoke',target:'portal',name:'shift'}})).rejects.toThrow('EXPERIMENT_WAIT_FOR_JOB');
    await invoke('scene_job',{jobId:'job-1'});
    expect(evaluateAction(records[0]).verified).toBe(true);
    expect(calls.filter(c=>c.name==='scene_interact')).toHaveLength(1);
    expect(calls.some(c=>c.name==='studio_files'||c.name==='studio_project')).toBe(false);
  });
  it('fails closed on the wrong world session',async()=>{
    const {connection}=fixture();
    const connect=createBlindConnector({connect:async()=>connection,expected:{...binding(),worldSessionId:'other'},records:[]});
    await expect(connect({})).rejects.toThrow('EXPERIMENT_SESSION_CHANGED');
    expect(connection.close).toHaveBeenCalledOnce();
  });
});
