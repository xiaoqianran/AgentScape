import {describe,it,expect} from 'vitest';
import {normalizeExecution} from '../../apps/agent-host/AgentExecution.js';
import {finalizeRun} from '../../apps/agent-host/AgentRunFinalizer.js';

const tree={id:'tree-check',kind:'object-exists',targetId:'tree'};
const criteria=[tree];
const result=value=>({content:[{type:'text',text:JSON.stringify(value)}]});
const accepted=(checks,revision=5)=>({
  schema:'agentscape.scene-result',operation:'verify',status:'succeeded',revision,
  verification:{status:'verified',evidence:{status:'world-accepted',checks:checks.map(check=>({...check,verified:true}))}}
});
const tool=(name,args,payload,callId=name)=>({name,callId,args,result:result(payload)});
const calls=[
  tool('scene_add_model',{model:{id:'tree'}},{status:'succeeded'}),
  tool('scene_verify',{criteria},accepted(criteria))
];
const normalizePi=()=>normalizeExecution('pi',calls);
const normalizeDsh=()=>{
  const events=[];
  for(const call of calls){
    events.push({type:'tool/call',data:{name:'mcp__agentscape__'+call.name,callId:call.callId,
      arguments:JSON.stringify(call.args)}});
    events.push({type:'tool/result',data:{message:{toolCallId:call.callId,...call.result}}});
  }
  return normalizeExecution('dsh',events);
};
function fixture({revision=5,after=revision,verification='verified',projectState=null,transformChecks=checks=>checks,snapshotFrame=12,imageFrame=snapshotFrame,omitSnapshot=false,observeProject=null}={}){
  const invoked=[],projectRead=[];
  const connection=async ({projectScope})=>({
    worldSessionId:'world-session',
    tools:['scene_verify','scene_observe','studio_project'].map(name=>({
      name,execute:async(_id,args)=>{
        invoked.push({name,args,projectScope});
        if(name==='scene_observe'){
          const count=invoked.filter(item=>item.name==='scene_observe').length;
          return result({schema:'agentscape.scene-object-page',revision:count===1?revision:after,...(observeProject?{projectBinding:observeProject}:{})});
        }
        if(name==='studio_project'){
          projectRead.push(args);
          return result(projectState || {active:true,revision:3,runningRevision:3,runtimeId:'runtime-1',project:{id:'world_abc'},observation:{project:{entities:[{id:'tree'}]}}});
        }
        const checks=transformChecks(args.criteria.map(check=>({...check,verified:verification==='verified'})));
        const value=verification==='verified' ? accepted(checks,revision) : {
          schema:'agentscape.scene-result',operation:'verify',status:'succeeded',revision,
          verification:{status:'unverified',evidence:{status:'world-incomplete',checks}}
        };
        if(args.snapshot&&!omitSnapshot){
          const binding={projectId:projectState?.project?.id||'world_abc',
            revision:projectState?.revision??3,runtimeId:projectState?.runtimeId||'runtime-1',sceneRevision:revision};
          const playback={frames:snapshotFrame,simulation:{tick:8}};
          value.snapshot={...binding,projectRevision:binding.revision,frame:snapshotFrame,tick:8,native:{...binding,status:'inspected',
            node:{nodePath:''},counts:{nodes:2,meshes:1},boundsComplete:true,playback}};
          if(args.snapshot==='visual')value.snapshot.image={...binding,status:'captured',mime:'image/jpeg',
            width:640,height:360,imageBase64:'a'.repeat(20),playback:{...playback,frames:imageFrame}};
        }
        return result(value);
      }
    })),
    close:async()=>{}
  });
  return {connection,invoked,projectRead};
}
const config={mcpUrl:'http://127.0.0.1:39015/agent-mcp',mcpToken:'a'.repeat(32)};
const finish=(backend,execution,fixtureOptions={},more={})=>{
  const mock=fixture(fixtureOptions);
  return finalizeRun({output:{backend,taskStatus:'incomplete',execution,message:'Tree built',...more},expectedWorldSessionId:'world-session',
    configuration:config,mcpConnector:mock.connection}).then(output=>({output,mock}));
};

describe('shared Pi / DSH execution and Host admission',()=>{
  it('normalizes both SDK formats and evaluates one identical live Runtime',async()=>{
    const pi=normalizePi(),dsh=normalizeDsh();
    expect(dsh).toEqual(pi);
    for(const backend of ['pi','dsh']){
      const {output,mock}=await finish(backend,backend==='pi'?pi:dsh);
      expect(output.taskStatus).toBe('completed');
      expect(output.verified).toBe(true);
      expect(output.schema).toBe('agentscape.agent-run');
      expect(output.world).toMatchObject({worldSessionId:'world-session',sceneRevision:5});
      expect(output.verification.checks).toHaveLength(2);
      expect(mock.invoked.map(call=>call.name)).toEqual(['scene_observe','scene_verify','scene_observe']);
      expect(mock.invoked.find(call=>call.name==='scene_verify').args.criteria)
        .toEqual([tree,{id:'host-world-valid',kind:'world-valid'}]);
    }
  });

  it('records specific failed checks and rejects a truncated terminal model response',async()=>{
    const broken=normalizeExecution('pi',[tool('scene_verify',{criteria}, {
      schema:'agentscape.scene-result',operation:'verify',status:'succeeded',revision:5,
      verification:{status:'unverified',evidence:{status:'world-incomplete',checks:[{id:'tree-check',kind:'object-exists',verified:false,reason:'ENTITY_NOT_FOUND'},null]}}
    })]);
    expect(broken[0].failedChecks).toEqual([{id:'tree-check',kind:'object-exists',reason:'ENTITY_NOT_FOUND'},{id:null,kind:null,reason:'CHECK_UNVERIFIED'}]);
    const {output,mock}=await finish('pi',normalizePi(),{},{finishReason:'length'});
    expect(output.verification.reason).toBe('MODEL_OUTPUT_TRUNCATED');
    expect(mock.invoked).toHaveLength(0);
  });
  it('samples an existing code world even when no new project or visual review was requested',async()=>{
    const observeProject={projectId:'world_abc',projectRevision:3,runningRevision:3,runtimeId:'runtime-1'};
    const {output,mock}=await finish('pi',normalizePi(),{observeProject});
    expect(output).toMatchObject({taskStatus:'completed',world:{projectId:'world_abc',runtimeId:'runtime-1'},
      evidence:{snapshot:{frame:12,tick:8},persistence:{required:false}}});
    expect(mock.invoked.find(call=>call.name==='scene_verify').args.snapshot).toBe('inspect');
    const stale=await finish('pi',normalizePi(),{observeProject:{...observeProject,runningRevision:2}});
    expect(stale.output.verification.reason).toBe('TASK_PROJECT_CHANGED');
  });
  it('rejects stale verification when a mutation followed scene_verify',async()=>{
    const execution=[...normalizePi(),...normalizeExecution('pi',[tool('studio_project',{operation:'run'},{status:'project-running'})])];
    const {output,mock}=await finish('pi',execution);
    expect(output.taskStatus).toBe('incomplete');
    expect(output.verification.reason).toBe('SCENE_VERIFICATION_STALE');
    expect(mock.invoked).toHaveLength(0);
  });

  it('rejects current Runtime failures and concurrent revision changes',async()=>{
    const runtime=await finish('dsh',normalizeDsh(),{verification:'unverified'});
    expect(runtime.output.taskStatus).toBe('incomplete');
    expect(runtime.output.verification.reason).toBe('SCENE_VERIFICATION_FAILED');
    const changed=await finish('pi',normalizePi(),{revision:5,after:6});
    expect(changed.output.taskStatus).toBe('incomplete');
    expect(changed.output.verification.reason).toBe('SCENE_REVISION_CHANGED');
  });

  it('refuses a successful independent response which omitted a required target',async()=>{
    const {output}=await finish('pi',normalizePi(),{transformChecks:checks=>checks.filter(check=>check.kind==='world-valid')});
    expect(output).toMatchObject({verified:false,taskStatus:'incomplete',verification:{reason:'SCENE_VERIFICATION_FAILED'},
      evidence:{worldStatus:'unverified',dimensions:{structure:{status:'unverified',checks:[{id:'tree-check',status:'unverified',reason:'CHECK_RESPONSE_MISMATCH'},{id:'host-world-valid',status:'verified'}]}}}});
  });
  it('requires the actual matching target even if the agent verified only world validity',async()=>{
    const execution=normalizeExecution('pi',[
      calls[0],tool('scene_verify',{criteria:[{id:'valid',kind:'world-valid'}]},
        accepted([{id:'valid',kind:'world-valid'}]))
    ]);
    const {output,mock}=await finish('pi',execution);
    expect(output.taskStatus).toBe('completed');
    expect(mock.invoked.find(call=>call.name==='scene_verify').args.criteria.some(
      check=>check.targetId==='tree'&&check.kind==='object-exists')).toBe(true);
  });

  it('distinguishes read-only tasks, empty DSH replies and failed tool calls',async()=>{
    const observe=tool('scene_observe',{}, {revision:5});
    const readOnly=await finish('dsh',normalizeExecution('dsh',[
      {type:'tool/call',data:{name:'mcp__agentscape__scene_observe',callId:'observe',arguments:'{}'}},
      {type:'tool/result',data:{message:{toolCallId:'observe',...observe.result}}}
    ]));
    expect(readOnly.output.taskStatus).toBe('no-mutation');
    expect(readOnly.mock.invoked).toHaveLength(0);
    const empty=await finish('dsh',[]);
    expect(empty.output.taskStatus).toBe('incomplete');
    const pending=normalizeExecution('dsh',[
      {type:'tool/call',data:{name:'mcp__agentscape__scene_add_model',callId:'pending',
        arguments:JSON.stringify({model:{id:'tree'}})}}
    ]);
    expect(pending[0].outcome.reason).toBe('TOOL_RESULT_MISSING');
    const failed=await finish('dsh',pending);
    expect(failed.output.verification.reason).toBe('UNRESOLVED_TOOL_FAILURE');
    expect(failed.output.verified).toBe(false);
  });

  it('refuses unbound or switched Studio sessions, including DSH re-attachment',async()=>{
    const unbound=await finalizeRun({output:{backend:'dsh',execution:normalizeDsh()},
      configuration:config,mcpConnector:fixture().connection});
    expect(unbound.verification.reason).toBe('WORLD_SESSION_UNBOUND');
    const switched=await finalizeRun({output:{backend:'dsh',execution:normalizeDsh()},
      expectedWorldSessionId:'original-session',configuration:config,mcpConnector:fixture().connection});
    expect(switched.verification.reason).toBe('WORLD_SESSION_CHANGED');
    const mismatched=await finalizeRun({output:{backend:'pi',worldSessionId:'other-session',
      execution:normalizePi()},expectedWorldSessionId:'world-session',configuration:config,
      mcpConnector:fixture().connection});
    expect(mismatched.verification.reason).toBe('WORLD_SESSION_CHANGED');
  });
  it('never classifies asset build submissions as read-only queries',async()=>{
    const execution=normalizeExecution('pi',[
      tool('asset_build_submit',{kind:'procedural'},{status:'succeeded'})
    ]);
    expect(execution[0].mutates).toBe(true);
    const {output}=await finish('pi',execution,{},{worldSessionId:'world-session'});
    expect(output.taskStatus).toBe('incomplete');
    expect(output.verification.reason).toBe('SCENE_VERIFICATION_MISSING');
  });
  it('reports a missing human approval as awaiting-approval, never as a completed mutation',async()=>{
    const execution=normalizeExecution('pi',[{
      name:'studio_project',callId:'attempt',args:{operation:'run'},
      result:result({code:'PROJECT_EXECUTION_REVIEW_REQUIRED'}),isError:true
    }]);
    expect(execution[0].outcome.reason).toBe('PROJECT_EXECUTION_REVIEW_REQUIRED');
    const {output}=await finish('pi',execution);
    expect(output.taskStatus).toBe('awaiting-approval');
    expect(output.verified).toBe(false);
    expect(output.verification.reason).toBe('PROJECT_EXECUTION_REVIEW_REQUIRED');
  });
  it('verifies a scoped project only after saving the matching running revision',async()=>{
    const project={id:'world_abc',worldSessionId:'world-session'};
    const edits=normalizeExecution('pi',[
      tool('studio_files',{operation:'write'},{status:'project-draft-saved',revision:3}),
      tool('studio_project',{operation:'run'},{status:'project-running',revision:3}),
      tool('studio_project',{operation:'save'},{status:'succeeded',projectId:project.id,projectRevision:3,runtimeId:'runtime-1',revision:5,value:{id:project.id,integrity:'a'.repeat(64)}})
    ]);
    const proof=normalizeExecution('pi',[tool('scene_verify',{criteria},accepted(criteria))]);
    const options={projectState:{active:true,revision:3,runningRevision:3,runtimeId:'runtime-1',project:{id:project.id},observation:{project:{entities:[{id:'tree'}]}}}};
    const mock=fixture(options);
    const acceptedProject=await finalizeRun({output:{backend:'dsh',execution:[...edits,...proof]},
      project,configuration:config,mcpConnector:mock.connection});
    expect(acceptedProject.taskStatus).toBe('completed');
    expect(acceptedProject.world).toMatchObject({projectId:'world_abc',projectRevision:3,runtimeId:'runtime-1',sceneRevision:5});
    expect(acceptedProject.savedCheckpoint).toEqual({projectId:project.id,projectRevision:3,runtimeId:'runtime-1',sceneRevision:5,digest:'a'.repeat(64)});
    expect(acceptedProject.verification.scope).toBe('world-state');
    expect(mock.invoked.filter(item=>item.name==='studio_project')).toHaveLength(2);
    expect(acceptedProject.evidence).toMatchObject({worldStatus:'verified',persistence:{status:'verified'},
      dimensions:{structure:{status:'verified',native:{status:'observed',counts:{meshes:1}}},behavior:{status:'not-required'},visual:{status:'not-required'}}});
    const pending=await finalizeRun({output:{backend:'pi',execution:[...edits,...proof]},project,configuration:config,
      mcpConnector:fixture(options).connection,deferVisualReview:true});
    expect(pending).toMatchObject({taskStatus:'awaiting-visual',verified:false,verification:{status:'verified'},
      evidence:{worldStatus:'verified',dimensions:{visual:{required:true,status:'pending'}}}});
    expect(pending.evidence.snapshot).toMatchObject({frame:12,tick:8,scope:'sampled-runtime-state',imageDigest:expect.stringMatching(/^[a-f0-9]{64}$/)});
    const wrongFrame=await finalizeRun({output:{backend:'pi',execution:[...edits,...proof]},project,configuration:config,
      mcpConnector:fixture({...options,imageFrame:13}).connection,deferVisualReview:true});
    expect(wrongFrame).toMatchObject({taskStatus:'incomplete',verified:false,verification:{reason:'VISUAL_SNAPSHOT_UNAVAILABLE'}});
    const missingFrame=await finalizeRun({output:{backend:'pi',execution:[...edits,...proof]},project,configuration:config,
      mcpConnector:fixture({...options,omitSnapshot:true}).connection});
    expect(missingFrame.verification.reason).toBe('PROJECT_SNAPSHOT_MISSING');
    const images=[];
    const sampled=await finalizeRun({output:{backend:'pi',execution:[...edits,...proof]},project,configuration:config,
      mcpConnector:fixture(options).connection,deferVisualReview:true,onVisualCapture:image=>images.push(image)});
    expect(images).toHaveLength(1);
    expect(JSON.stringify(sampled)).not.toContain('imageBase64');
    // A free-form THREE.Scene can be visually rich without registerEntity() calls.
    const emptyRegistry=fixture({projectState:{...options.projectState,observation:{project:{entities:[]}}}});
    const noSemantics=await finalizeRun({output:{backend:'pi',execution:[...edits,...normalizeExecution('pi',[
      tool('scene_verify',{criteria:[{id:'valid',kind:'world-valid'}]},accepted([{id:'valid',kind:'world-valid'}]))
    ])]},project,configuration:config,mcpConnector:emptyRegistry.connection});
    expect(noSemantics.taskStatus).toBe('completed');
    expect(noSemantics.verification.scope).toBe('world-state');
    const noSave=await finalizeRun({output:{backend:'pi',execution:[...edits.slice(0,2),...proof]},
      project,configuration:config,mcpConnector:mock.connection});
    expect(noSave.verification.reason).toBe('PROJECT_NOT_SAVED');
    // Undo/redo is a mutation even when neither the source nor project revision changes.
    const undo=normalizeExecution('pi',[tool('scene_history',{operation:'undo'},{status:'succeeded',revision:6})]);
    expect(undo[0]).toMatchObject({mutates:true,operation:'undo'});
    const unsavedUndo=await finalizeRun({output:{backend:'pi',execution:[...edits,...undo,...proof]},project,configuration:config,mcpConnector:mock.connection});
    expect(unsavedUndo.verification.reason).toBe('PROJECT_NOT_SAVED');
    const missingEvidence=await finalizeRun({output:{backend:'pi',execution:[...edits.slice(0,2),
      ...normalizeExecution('pi',[tool('studio_project',{operation:'save'},{status:'succeeded'})]),...proof]},
      project,configuration:config,mcpConnector:mock.connection});
    expect(missingEvidence.verification.reason).toBe('PROJECT_SAVE_EVIDENCE_MISSING');
    const sceneChanged=await finalizeRun({output:{backend:'pi',execution:[...edits,...proof]},project,
      configuration:config,mcpConnector:fixture({...options,revision:6}).connection});
    expect(sceneChanged.verification.reason).toBe('PROJECT_SAVE_STALE');
    const rerun=await finalizeRun({output:{backend:'dsh',execution:[...edits,...proof]},project,
      configuration:config,mcpConnector:fixture({projectState:{...options.projectState,runtimeId:'runtime-2'}}).connection});
    expect(rerun.verification.reason).toBe('PROJECT_SAVE_STALE');
    const changed=await finalizeRun({output:{backend:'pi',execution:[...edits,...proof]},
      project,configuration:config,mcpConnector:fixture({
        projectState:{active:true,revision:4,runningRevision:3,project:{id:project.id}}
      }).connection});
    expect(changed.verification.reason).toBe('TASK_PROJECT_CHANGED');
  });
});

it('preserves a partial batch and its failure after an unrelated successful edit',async()=>{
 const execution=normalizeExecution('pi',[
  tool('scene_apply',{operations:[{type:'remove',id:'a'}]},{status:'failed',mutation:'partial',revision:12,value:{applied:[{},{}],failed:{index:2}}},'first'),
  tool('scene_apply',{operations:[{type:'remove',id:'b'}]},{status:'succeeded',revision:13},'second')
 ]);
 const run=await finalizeRun({output:{execution,worldSessionId:'world-session'}});
 expect(run.verification.reason).toBe('UNRESOLVED_TOOL_FAILURE');
 expect(run.mutations[0]).toMatchObject({mutation:'partial',appliedCount:2,failedIndex:2,revision:12});
 expect(run.unresolvedMutations).toContainEqual(expect.objectContaining({operationId:'first',tool:'scene_apply'}));
});

it.each(['running','failed','cancelled','quarantined','succeeded'])('checks the live job receipt before final acceptance: %s',async status=>{
 const execution=normalizeExecution('pi',[
  tool('scene_interact',{interaction:{action:'custom',target:'tree',name:'grow'}},{id:'job_1',status:'running'},'start'),
  tool('scene_verify',{criteria},accepted(criteria),'verify')
 ]);
 expect(execution[0].jobId).toBe('job_1');
 const mock=fixture();
 const run=await finalizeRun({output:{execution,worldSessionId:'world-session'},expectedWorldSessionId:'world-session',configuration:config,
  mcpConnector:async options=>{
   const conn=await mock.connection(options);
   conn.tools.push({name:'scene_job',execute:async(_id,args)=>{
    mock.invoked.push({name:'scene_job',args});
    return result({id:'job_1',status,result:status==='running'?null:{status}});
   }});
   return conn;
  }});
 expect(mock.invoked[0]).toMatchObject({name:'scene_job',args:{jobId:'job_1'}});
 expect(run.taskStatus).toBe(status==='succeeded'?'completed':'incomplete');
 expect(run.verified).toBe(status==='succeeded');
 if(status!=='succeeded')expect(run.unresolvedMutations).toContainEqual(expect.objectContaining({jobId:'job_1'}));
});
it('fails closed when a running interaction has no job identity',async()=>{
 const execution=normalizeExecution('pi',[tool('scene_interact',{}, {status:'running'},'start'),tool('scene_verify',{criteria},accepted(criteria),'verify')]);
 const {output,mock}=await finish('pi',execution);
 expect(output.verification.reason).toBe('SCENE_JOB_ID_MISSING');
 expect(mock.invoked).toHaveLength(0);
});
