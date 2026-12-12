import { describe, it, expect, vi } from 'vitest';
import { StudioCodeProjects } from '../../apps/studio/code-project/StudioCodeProjects.js';
import { AuthoringWorldStore } from '../../apps/studio/persistence/AuthoringWorldStore.js';
import { openCodeProject } from '../../application/native-scene/CodeProject.js';
import { AgentTools } from '../../application/AgentTools.js';
import { ToolCallingAgent } from '../../modules/agent/ToolCallingAgent.js';

const source = `export function createProject({THREE,state}) {
 let value=state?.value ?? 1;
 return {scene:new THREE.Scene(),camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}},
 setup({scene}) { scene.registerEntity({id:'counter',read:()=>({value})});
 scene.registerAction({target:'counter',name:'increment',execute(){value++;},verify({before,after}){return after.value===before.value+1;}}); },
 serialize(){return {value};},restore(s){value=s.value;}};
}`;
const project = {schema:'agentscape.code-project',schemaVersion:1,id:'counter_world',name:'Counter',source,resources:{}};
const open = options => openCodeProject({...options,autoStart:false});
async function fixture(store = new AuthoringWorldStore({indexedDBImpl:null})) {
 const base=await open({project:{...project,id:'base'},authorized:true});
 const controller=new StudioCodeProjects({baseWorld:base.world,baseScene:base.scene,store,open});
 return {base,controller,tools:controller.wrapTools(new AgentTools(base.world)),close(){controller.dispose();base.close();}};
}

async function runProject(controller,options) {
  return controller.run(options);
}

it('keeps imported native source and executable entry in sync across edits and ZIP handoff',async()=>{
  const {importSourceFolder,exportSourceFolder,importSourceZip}=await import('../../apps/studio/code-project/SourceFolder.js');
  const main="import * as THREE from 'three'; const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(),renderer=new THREE.WebGLRenderer(); scene.name='first';renderer.render(scene,camera);";
  const native=await importSourceFolder([{webkitRelativePath:'desk/main.js',size:main.length,text:async()=>main}]);
  const {controller,close}=await fixture();
  try {
    await controller.write({create:true,project:native});
    await controller.editFile({action:'patch',path:'main.js',oldText:'first',newText:'second',expectedRevision:1});
    const restored=await importSourceZip(await exportSourceFolder(controller.snapshot().project));
    expect(restored.files['main.js']).toContain('second');
    expect(restored.source).toContain("scene.name='second'");
    await controller.write({source:restored.source+'\n// custom',expectedRevision:2});
    await expect(controller.editFile({action:'patch',path:'main.js',oldText:'second',newText:'third',expectedRevision:3})).rejects.toThrow('PROJECT_NATIVE_ADAPTER_CONFLICT');
    expect(controller.snapshot().project.source).toContain('// custom');
  } finally {close();}
});

it('stages a known import repair without mutating the draft until review',async()=>{
  const {controller,close}=await fixture();
  try{
    const source="import 'three/examples/jsm/controls/OrbitControls'; export function createProject(){}";
    await controller.write({create:true,project:{...project,entry:'main.js',source}});
    expect(controller.read().compatibility.repairable).toBe(true);
    const {previewId}=await controller.previewGeneratedChanges({operation:'preview_repair',expectedRevision:1});
    expect(controller.snapshot().project.source).toBe(source);
    await controller.applyBatch({previewId,expectedRevision:1});
    expect(controller.snapshot().project.source).toContain('three/addons/controls/OrbitControls.js');
  }finally{close();}
});

describe('Studio complete code project ownership',()=>{
 it('retries only transient capture readiness and pins the runtime across the wait',async()=>{
  const controller=new StudioCodeProjects();controller.runtimeId='first-runtime';
  const capture=vi.spyOn(controller,'capture').mockImplementationOnce(()=>{
    controller.runtimeId='second-runtime';
    throw Object.assign(new Error('VISUAL_CANVAS_NOT_READY'),{code:'VISUAL_CANVAS_NOT_READY'});
  }).mockImplementation(options=>{
    if(options.expectedRuntimeId!==controller.runtimeId)throw Object.assign(new Error('PROJECT_RUNTIME_CONFLICT'),{code:'PROJECT_RUNTIME_CONFLICT'});
    return {status:'captured'};
  });
  await expect(controller.captureWhenReady({expectedRevision:1})).rejects.toThrow('PROJECT_RUNTIME_CONFLICT');
  expect(capture).toHaveBeenCalledTimes(2);
  expect(capture.mock.calls.every(([options])=>options.expectedRuntimeId==='first-runtime')).toBe(true);
  capture.mockReset().mockImplementationOnce(()=>{throw Object.assign(new Error('VISUAL_CANVAS_NOT_READY'),{code:'VISUAL_CANVAS_NOT_READY'});})
    .mockReturnValue({status:'captured',width:640,height:360});
  await expect(controller.captureWhenReady({expectedRevision:1,expectedRuntimeId:'second-runtime'})).resolves.toMatchObject({width:640,height:360});
  expect(capture).toHaveBeenCalledTimes(2);
 });
 it('retries an entire verification snapshot and pins the edit revision and runtime',async()=>{
  const f=await fixture();
  try{
   await f.controller.write({create:true,project});await runProject(f.controller);
   const c=f.controller,criteria=[{id:'valid',kind:'world-valid'}];
   const verify=vi.spyOn(c,'verifySnapshot').mockReturnValueOnce({snapshot:{frame:1,tick:0,imageError:'VISUAL_CANVAS_NOT_READY'}})
    .mockReturnValueOnce({snapshot:{frame:2,tick:1,image:{status:'captured'}}});
   expect(await c.verifySnapshotWhenReady(criteria,'visual')).toMatchObject({snapshot:{frame:2,tick:1}});
   expect(verify).toHaveBeenCalledTimes(2);
   verify.mockReset().mockImplementation(()=>{c.runtimeId='changed';return {snapshot:{imageError:'VISUAL_CANVAS_NOT_READY'}};});
   await expect(c.verifySnapshotWhenReady(criteria,'visual')).rejects.toThrow('PROJECT_RUNTIME_CONFLICT');
  }finally{f.close();}
 });
 it('samples one host frame without stepping playback and refuses a frame advance during verification',async()=>{
  const f=await fixture();
  try {
   await f.controller.write({create:true,project});await runProject(f.controller);
   const c=f.controller,session=c.session;
   session.frame(100);
   const before=session.playback.status();
   const criteria=[{id:'valid',kind:'world-valid'}];
   const verified=c.verifySnapshot(criteria,'inspect');
   expect(verified.snapshot).toMatchObject({frame:before.frames,tick:before.simulation.tick,native:{status:'inspected'}});
   expect(session.playback.status()).toEqual(before);
   const inspect=c.inspect.bind(c);
   const spy=vi.spyOn(c,'inspect').mockImplementation(options=>{session.frame(200);return inspect(options);});
   expect(()=>c.verifySnapshot(criteria,'inspect')).toThrow('PROJECT_SNAPSHOT_CHANGED');
   spy.mockRestore();
  } finally {f.close();}
 });
 it('creates a distinct draft once and resumes it after reconnect without discarding edits',async()=>{
  const f=await fixture();let other;
  try {
   await f.controller.write({create:true,project});await runProject(f.controller,);
   const id='world_'+'a'.repeat(32);
   const created=await f.controller.createForTask({id});
   expect(f.controller.session).toBeNull();
   const written=await f.controller.write({source,expectedRevision:created.revision});
   expect(await f.controller.createForTask({id})).toEqual({id,revision:written.revision});
   other=await fixture(f.controller.store);
   await other.controller.createForTask({id});
   expect(other.controller.draft.source).toBe(source);
   expect((await other.controller.store.list()).map(item=>item.id).sort()).toEqual([project.id,id].sort());
   await runProject(other.controller,);
   expect(other.controller.scene.inspect('counter').state.value).toBe(1);
  } finally {other?.close();f.close();}
 });
 it('routes tools to the visible instance, retains state across edits, persists and reopens in another controller',async()=>{
  const f=await fixture();let other;
  try {
   await f.controller.write({create:true,project});await runProject(f.controller,);
   expect(f.tools.runtime).toBe(f.controller.session.world);
   await f.tools.call('interactScene',{interaction:{action:'custom',target:'counter',name:'increment'}});
   expect(f.controller.scene.inspect('counter').state.value).toBe(2);
   await f.controller.write({expectedRevision:1,source:source.replace('value++;','value+=2;')});
   await expect(f.controller.save()).rejects.toThrow('RUN_DRAFT_BEFORE_SAVE');
   await runProject(f.controller,{expectedRevision:2});
   expect(f.controller.scene.inspect('counter').state.value).toBe(2);
   const action=await f.tools.call('interactScene',{interaction:{action:'custom',target:'counter',name:'increment'}});
   expect(action.verification.status).toBe('unverified'); // New execute no longer meets old verifier.
   const saved=await f.tools.call('saveStudioProject');
   expect(saved.value.state.value).toBe(4);
   other=await fixture(f.controller.store);
   await other.controller.load(project.id);await runProject(other.controller,);
   expect(other.controller.scene.inspect('counter').state.value).toBe(4);
   expect(other.controller.draft.source).toContain('value+=2;');
   await f.controller.close();expect(f.tools.runtime).toBe(f.base.world);
  } finally {other?.close();f.close();}
 },30000);
 it('keeps the old session on syntax/setup failure, rejects stale edits and prevents replacement during actions',async()=>{
  const f=await fixture();
  try {
   await f.controller.write({create:true,project});await runProject(f.controller,);const active=f.controller.session;
   await expect(f.controller.write({source:'bad',expectedRevision:0})).rejects.toThrow('PROJECT_REVISION_CONFLICT');
   await f.controller.write({source:'syntax error !!!',expectedRevision:1});
   await expect(runProject(f.controller,)).rejects.toThrow();expect(f.controller.session).toBe(active);
   let release;
   active.scene.registerAction({target:'counter',name:'wait',execute:()=>new Promise(resolve=>{release=resolve;})});
   const job=active.scene.interact({action:'custom',target:'counter',name:'wait'});await Promise.resolve();
   await expect(f.controller.close()).rejects.toThrow('SCENE_BUSY');
   await expect(runProject(f.controller,)).rejects.toThrow('SCENE_BUSY');
   release();await active.scene.waitJob(job.id);
   await f.controller.close();
   expect((await f.controller.store.load(project.id)).document.project).toMatchObject({source:'syntax error !!!',state:{value:1}});
  }finally{f.close();}
 },30000);
 it('preserves the previous session when replacement observation fails',async()=>{
  const f=await fixture();
  try {
   await f.controller.write({create:true,project});
   await runProject(f.controller,);
   const previous=f.controller.session;
   f.controller.open=async options=>{
    const next=await open(options);
    next.scene.observe=()=>{throw new Error('observation failed');};
    return next;
   };
   await expect(runProject(f.controller,)).rejects.toThrow('observation failed');
   expect(f.controller.session).toBe(previous);
   expect(f.controller.snapshot().active).toBe(true);
   expect(f.controller.busy).toBe(false);
   expect(f.controller.scene.inspect('counter').state.value).toBe(1);
  } finally {f.close();}
 },30000); it('rolls back project runtime and tools if activation fails',async()=>{
  const f=await fixture();
  try {
   await f.controller.write({create:true,project});
   await runProject(f.controller,);
   const previous=f.controller.session, originalTools=f.controller.activeTools;
   let visible=previous, failOnce=true;
   f.controller.onActivate=session=>{
    visible=session;
    if(failOnce && session!==previous) {failOnce=false;throw new Error('view activation failed');}
   };
   await expect(runProject(f.controller,)).rejects.toThrow('view activation failed');
   expect(f.controller.session).toBe(previous);
   expect(f.controller.activeTools).toBe(originalTools);
   expect(f.tools.runtime).toBe(previous.world);
   expect(visible).toBe(previous);
   expect(f.controller.scene.inspect('counter').state.value).toBe(1);
  }finally{f.close();}
 },30000);

 it('preserves the running project when closing the editor view fails',async()=>{
  const f=await fixture();
  try {
   await f.controller.write({create:true,project});
   await runProject(f.controller,);
   const previous=f.controller.session;
   let visible=previous;
   f.controller.onActivate=session=>{
    visible=session;
    if(session===null) throw new Error('close view failed');
   };
   await expect(f.controller.close()).rejects.toThrow('close view failed');
   expect(f.controller.session).toBe(previous);
   expect(f.controller.snapshot().active).toBe(true);
   expect(f.controller.busy).toBe(false);
   expect(visible).toBe(previous);
   expect(f.controller.scene.inspect('counter').state.value).toBe(1);
  }finally{f.close();}
 },30000);
 it('restores the old session if releasing it fails during replacement',async()=>{
  const f=await fixture();
  try {
   await f.controller.write({create:true,project});
   await runProject(f.controller,);
   const previous=f.controller.session;
   const originalClose=previous.close;
   let active=previous;
   f.controller.onActivate=session=>{active=session;};
   previous.close=()=>{throw new Error('old close failed');};
   try {
    await expect(runProject(f.controller,)).rejects.toThrow('old close failed');
    expect(f.controller.session).toBe(previous);
    expect(active).toBe(previous);
    expect(f.controller.scene.inspect('counter').state.value).toBe(1);
   }finally{previous.close=originalClose;}
  }finally{f.close();}
 },30000);

 it('restores the project view when closing its session fails',async()=>{
  const f=await fixture();
  try {
   await f.controller.write({create:true,project});
   await runProject(f.controller,);
   const previous=f.controller.session;
   const originalClose=previous.close;
   let active=previous;
   f.controller.onActivate=session=>{active=session;};
   previous.close=()=>{throw new Error('project close failed');};
   try {
    await expect(f.controller.close()).rejects.toThrow('project close failed');
    expect(f.controller.session).toBe(previous);
    expect(active).toBe(previous);
    expect(f.controller.snapshot().active).toBe(true);
   }finally{previous.close=originalClose;}
  }finally{f.close();}
 },30000);
 it('executes the actual AI loop to create, run, discover, invoke, edit, rerun and save a world',async()=>{
  const f=await fixture();let round=0;
  const steps=[
   ['readStudioProject',{}],['writeStudioProject',{create:true,source,name:'AI world'}],['runStudioProject',{}],
   ['planSceneTask',{criteria:[{id:'changed',kind:'state-equals',targetId:'counter',stateKey:'value',value:2}]}],
   ['interactScene',{goalId:'changed',interaction:{action:'custom',target:'counter',name:'increment'}}],
   ['patchStudioProject',{oldText:'serialize(){',newText:'// Edited by AI\n serialize(){',expectedRevision:1}],['runStudioProject',{}],['saveStudioProject',{}]
  ];
  try {
   const agent=new ToolCallingAgent({tools:f.tools,maxSteps:12,gateway:{isConfigured:()=>true,complete:async request=>{
    if(round===3)expect(request.context.scene.project.entities[0].actions[0].name).toBe('increment');
    if(round===3)expect(request.tools.map(t=>t.name)).not.toContain('runWorldPipeline');
    const step=steps[round++];
    // A user approval happens out-of-band before each AI run request.
    return step?{toolCalls:[{id:'call'+round,name:step[0],args:step[1]}]}:{message:'Saved',toolCalls:[]};
   }}});
   const result=await agent.run('Create a world, increment, modify the source, run and save');
   expect(result.taskStatus).toBe('completed');
   expect(result.execution.filter(e=>e.executed).map(e=>e.tool)).toEqual(steps.map(s=>s[0]));
   const saved=await f.controller.store.load(f.controller.draft.id);
   expect(saved.document.project.state).toEqual({value:2});expect(saved.document.project.source).toContain('Edited by AI');
  }finally{f.close();}
 },30000);
 it('patches a unique fragment through Agent tools with optimistic revision checks and durable source',async()=>{
  const f=await fixture();
  try {
   await f.controller.write({create:true,project});
   const edited=await f.tools.call('patchStudioProject',{oldText:'value++;',newText:'value+=3;',expectedRevision:1});
   expect(edited).toMatchObject({status:'project-source-patched',revision:2});
   expect(f.controller.draft.source).toContain('value+=3;');
   expect((await f.controller.store.load(project.id)).document.project.source).toContain('value+=3;');
   await runProject(f.controller,);
   const called=await f.tools.call('interactScene',{interaction:{action:'custom',target:'counter',name:'increment'}});
   expect(called.verification.status).toBe('unverified');
   expect(f.controller.scene.inspect('counter').state.value).toBe(4);
  }finally{f.close();}
 },30000);
 it('rejects ambiguous, missing, identical, invalid and stale patches without modifying source',async()=>{
  const f=await fixture();
  try {
   await f.controller.write({create:true,project});
   const original=f.controller.draft.source;
   for (const [patch,code] of [
    [{oldText:'value',newText:'x',expectedRevision:1},'PROJECT_PATCH_AMBIGUOUS'],
    [{oldText:'missing',newText:'x',expectedRevision:1},'PROJECT_PATCH_NOT_FOUND'],
    [{oldText:'value++;',newText:'value++;',expectedRevision:1},'PROJECT_PATCH_UNCHANGED'],
    [{oldText:'',newText:'x',expectedRevision:1},'PROJECT_PATCH_INVALID'],
    [{oldText:'value++;',newText:'x',expectedRevision:0},'PROJECT_REVISION_CONFLICT'],
   ]) {
    await expect(f.controller.patch(patch)).rejects.toThrow(code);
    expect(f.controller.draft.source).toBe(original);
    expect(f.controller.revision).toBe(1);
   }
  }finally{f.close();}
 },30000);
 it('rejects storage failure before replacing a draft and serializes concurrent operations',async()=>{
  const f=await fixture();
  try {
   await f.controller.write({create:true,project});
   const original=f.controller.store.save;let reject;
   f.controller.store.save=()=>new Promise((_,fail)=>{reject=fail;});
   const write=f.controller.write({expectedRevision:1,source:source+'\n// pending'});
   await expect(runProject(f.controller,)).rejects.toThrow('PROJECT_BUSY');
   await new Promise(resolve=>setTimeout(resolve,0));reject(new Error('disk full'));
   await expect(write).rejects.toThrow('disk full');
   expect(f.controller.draft.source).toBe(source);expect(f.controller.revision).toBe(1);
   f.controller.store.save=original;
  }finally{f.close();}
 });
 it('keeps the save lock through persistence and accepts the next save only after completion',async()=>{
  const f=await fixture();
  try {
   await f.controller.write({create:true,project});
   await runProject(f.controller,);
   const store=f.controller.store,save=store.save.bind(store);
   let release;
   const pending=new Promise(resolve=>{release=resolve;});
   store.save=async args=>{await pending;return save(args);};
   const first=f.controller.save();
   await expect(f.controller.save()).rejects.toThrow('PROJECT_BUSY');
   expect(f.controller.busy).toBe(true);
   release();
   const result=await first;
   expect(result.value.id).toBe(project.id);
   expect(f.controller.busy).toBe(false);
   expect((await f.controller.save()).value.id).toBe(project.id);
  }finally{f.close();}
 },30000);

});

it('rejects writes to the outgoing project while a replacement opens',async()=>{
 const f=await fixture();
 try {
  await f.controller.write({create:true,project});
  await runProject(f.controller);
  const old=f.controller.session;
  const openNext=f.controller.open;
  f.controller.open=async options=>{
   const next=await openNext(options);
   await expect(old.world.mutate('concurrent spawn',()=>old.world.spawn('chair',{id:'during_open'}))).rejects.toMatchObject({code:'WORLD_MUTATION_BUSY'});
   return next;
  };
  await runProject(f.controller);
  expect(f.controller.session).not.toBe(old);
  expect(f.controller.session.world.store.has('during_open')).toBe(false);
 }finally{f.close();}
});

it('refuses a stale save from another project editor',async()=>{
 const store=new AuthoringWorldStore({indexedDBImpl:null});
 const a=await fixture(store),b=await fixture(store);
 try {
  await a.controller.write({create:true,project});
  await b.controller.load(project.id);
  await a.controller.write({name:'first',expectedRevision:a.controller.revision});
  await expect(b.controller.write({name:'second',expectedRevision:b.controller.revision})).rejects.toMatchObject({code:'PROJECT_STORAGE_CONFLICT'});
  expect((await store.load(project.id)).name).toBe('first');
 }finally{a.close();b.close();}
});

it('rebuilds a quarantined project only from an explicitly selected saved checkpoint',async()=>{
 const f=await fixture();
 try{
  const c=f.controller;
  await c.write({create:true,project});
  await c.run();
  await c.save();
  const prior=c.session;
  const checkpoint=await c.store.load(project.id);
  prior.scene.registerAction({target:'counter',name:'hung',timeoutMs:20,execute:()=>new Promise(()=>{})});
  const job=prior.scene.interact({target:'counter',name:'hung',action:'custom'});
  expect((await prior.scene.waitJob(job.id)).status).toBe('quarantined');
  await expect(c.run()).rejects.toThrow('PROJECT_RUNTIME_QUARANTINED');
  await c.run({recoverFromCheckpoint:true});
  expect(prior.scene.getLifecycleState()).toBe('closed');
  expect(c.session.scene.getLifecycleState()).toBe('ready');
  expect(await c.store.load(project.id)).toEqual(checkpoint);
 }finally{f.close();}
});

it('holds the final capture during persistence and thaws on a storage failure',async()=>{
 const f=await fixture();
 try {
  const c=f.controller;
  await c.write({create:true,project});await c.run();
  const old=c.session;
  const persist=vi.spyOn(c,'persist').mockImplementationOnce(async()=>{
   await expect(old.world.mutate('late',()=>true)).rejects.toMatchObject({code:'WORLD_MUTATION_BUSY'});
   expect(old.world.stepSimulation(1/60)).toBe(false);
   throw Error('storage fault');
  });
  await expect(c.close()).rejects.toThrow('storage fault');
  expect(c.session).toBe(old);
  persist.mockRestore();
  await old.world.mutate('resumed',()=>old.world.spawn('cup',{id:'resumed'}));
  await c.close();
  expect(c.session).toBeNull();
 }finally{f.close();}
});

it('schedules previews only after successful activation and save; editing invalidates pending capture',async()=>{
  const f=await fixture();
  const id='world_'+ 'a'.repeat(32);
  const capture={schedule:vi.fn(async()=>true),cancel:vi.fn()};
  f.controller.previewCapture=capture;
  try{
    await f.controller.write({create:true,project:{...project,id}});
    expect(capture.schedule).not.toHaveBeenCalled();
    await f.controller.run({expectedRevision:f.controller.revision});
    const first=capture.schedule.mock.calls[0][0];
    expect(first.id).toBe(id);expect(first.version).toBe(1);expect(first.isCurrent()).toBe(true);
    await f.controller.save();
    const second=capture.schedule.mock.calls[1][0];
    expect(second.version).toBe(2);expect(first.isCurrent()).toBe(false);
    await f.controller.write({source:'export function createProject( {',expectedRevision:f.controller.revision});
    expect(second.isCurrent()).toBe(false);
    await expect(f.controller.run({expectedRevision:f.controller.revision})).rejects.toThrow();
    expect(capture.schedule).toHaveBeenCalledTimes(2);
  }finally{f.close();}
});
