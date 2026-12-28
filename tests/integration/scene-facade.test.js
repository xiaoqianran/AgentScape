import { describe, it, expect, vi } from 'vitest';
import { openScene, createSceneFacade } from '../../application/scene/SceneFacade.js';
import { createSession } from '../../application/createSession.js';
import { AgentTools } from '../../application/AgentTools.js';
import { createMonumentHall } from '../../modules/world/content/monumentHall.js';
import { createBlankWorld } from '../../modules/world/content/blankWorld.js';
import * as THREE from 'three';

const project = { schema: 'agentscape.scene-project', schemaVersion: 1, name: 'Contract', environment: { type: 'builtin', id: 'monument-hall' }, objects: [] };
async function finish(scene, job) {
  for (let tick = 0; scene.getJob(job.id).status === 'running' && tick < 12000; tick++) {
    scene.step();
    if (tick % 12 === 0) await new Promise(resolve => setTimeout(resolve, 0)); else await Promise.resolve();
  }
  expect(scene.getJob(job.id).status).not.toBe('running');
  return scene.waitJob(job.id);
}
describe('single Scene application service', () => {
  it('distinguishes an explicit empty verification from the default live check across Scene and Skills', async () => {
    const {scene,world}=createSession(null,{environmentFactory:()=>createMonumentHall({loadAssets:false})});
    try {
      await world.init();
      const tools=new AgentTools(world,{scene,source:'studio-ui'});
      const incomplete={status:'world-incomplete',verifiedCount:0,checks:[{reason:'ACCEPTANCE_CRITERIA_EMPTY'}]};
      expect(scene.verify([])).toMatchObject({verification:{status:'unverified'},value:incomplete});
      expect(scene.verify()).toMatchObject({verification:{status:'verified'},value:{checks:[{kind:'world-valid',verified:true}]}});
      expect(scene.verify([{id:'missing',kind:'object-exists',targetId:'absent'}])).toMatchObject({verification:{status:'unverified'}});
      await expect(tools.call('verifyScene',{criteria:[]})).rejects.toMatchObject({code:'invalid_input'});
      expect(await tools.call('verifyScene',{criteria:[{id:'valid',kind:'world-valid'}]})).toMatchObject({status:'world-accepted'});
      expect(await tools.call('evaluateWorldAcceptance',{criteria:[]})).toMatchObject({...incomplete,acceptanceBundle:{criteria:[]}});
      expect(await tools.call('replayWorldAcceptance',{})).toMatchObject({...incomplete,replay:{status:'replayed'}});
    } finally {scene.close();world.dispose();}
  });
  it('discovers native environment interactions and distinguishes activation from verified physics', async () => {
    const session=createSession(null,{environmentFactory:createBlankWorld});
    await session.world.init();
    const {world,scene}=session;
    try {
      await scene.addModel({id:'agent',asset:'builtin://agent',level:'physical',position:[0,0,0]});
      const mesh=new THREE.Mesh(new THREE.BoxGeometry(.2,.2,.2),new THREE.MeshBasicMaterial());
      mesh.position.set(0,1,0.5);
      world.environment.root.add(mesh);
      const tools=new AgentTools(world,{scene,source:'studio-ui'});
      const malformed={id:'agent',position:[1,'oops',0]};
      await expect(tools.call('moveObject',malformed)).rejects.toMatchObject({code:'invalid_input',diagnostics:[{path:'position.1'}]});
      await expect(scene.executeSkill('moveObject',{id:'agent',position:[0,0,0],extra:true})).rejects.toMatchObject({code:'invalid_input'});
      let activated=0;
      world.environment.interactions=[{id:'switch_1',label:'Demo switch',object:mesh,activate:()=>{activated++;}}];

      const observed=scene.observe({actor:'agent'}).nativeInteractions;
      expect(observed.count).toBe(1);
      expect(observed.items[0]).toMatchObject({
        id:'switch_1',verification:'native-provisional',executeVia:'activateEnvironmentInteract'
      });
      const job=scene.interact({action:'activate',actor:'agent',target:'switch_1'});
      const outcome=await scene.waitJob(job.id);
      expect(outcome).toMatchObject({
        status:'succeeded',
        result:{verification:{status:'unverified'},value:{provisional:true,physicsVerified:false}}
      });
      expect(activated).toBe(1);
      mesh.position.set(9,1,0);
      const blocked=await scene.waitJob(scene.interact({action:'activate',actor:'agent',target:'switch_1'}).id);
      expect(blocked).toMatchObject({status:'failed',result:{value:{reason:'OUT_OF_REACH'}}});
      expect(activated).toBe(1);
      expect(()=>scene.interact({action:'activate',actor:'agent',target:'missing'})).toThrow('INTERACTION_UNAVAILABLE');
      expect(()=>scene.interact({action:'activate',actor:'fake',target:'switch_1'})).toThrow('ACTOR_NOT_AGENT');
    } finally {scene.close();world.dispose();}
  });
  it.each(['blank-world','industrial-cabinet-lab','suzhou-garden'])('uses catalog environment %s without silently opening Monument Hall', async id => {
    const scene=await openScene({project:{...project,environment:{type:'builtin',id}}});
    try {
      expect(scene.snapshot().metadata.environment).toBe(id);
      expect((await scene.save()).value.project.environment.id).toBe(id);
    } finally {scene.close();}
  },30000);
  it('explicitly refuses headless browser-only and unknown environments', async () => {
    await expect(openScene({project:{...project,environment:{type:'builtin',id:'magic-cabin'}}}))
      .rejects.toMatchObject({code:'ENVIRONMENT_REQUIRES_BROWSER'});
    await expect(openScene({project:{...project,environment:{type:'builtin',id:'does-not-exist'}}}))
      .rejects.toMatchObject({code:'INVALID_DOCUMENT'});
    for(const removedId of ['house-world','house-door-world']){
      await expect(openScene({project:{...project,environment:{type:'builtin',id:removedId}}}))
        .rejects.toMatchObject({code:'INVALID_DOCUMENT'});
    }
  });
  it('keeps the scene locked while a recipe is being compiled and admitted', async () => {
    const session = createSession(null, { environmentFactory: () => createMonumentHall({ loadAssets: false }) });
    await session.world.init();
    const assets = session.world.assetModule;
    const original = assets.importRecipe.bind(assets);
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    assets.importRecipe = async recipe => { await gate; return original(recipe); };
    const pending = session.scene.addModel({ id:'box', asset:{ schema:'agentscape.asset-recipe', schemaVersion:1,
      id:'example/locked', parts:[{ id:'body', geometry:{ type:'box', size:[1,1,1] } }] } });
    try {
      expect(() => session.scene.close()).toThrow('SCENE_BUSY');
      await expect(session.world.withWorldSwitch(()=>{})).rejects.toMatchObject({code:'WORLD_MUTATION_BUSY'});
      await expect(session.scene.save()).rejects.toMatchObject({ code:'SCENE_BUSY' });
      await expect(session.scene.addModel({ id:'cup', asset:'builtin://cup' })).rejects.toMatchObject({ code:'SCENE_BUSY' });
      release();
      expect((await pending).status).toBe('succeeded');
      expect(session.scene.observe().objects.map(object => object.id)).toEqual(['box']);
    } finally {
      release(); await pending.catch(() => {});
      session.scene.close(); session.world.dispose();
    }
  });
  it('uses the existing Runtime store and a single service across session consumers', async () => {
    const session = createSession(null, { environmentFactory: () => createMonumentHall({ loadAssets: false }) });
    await session.world.init();
    try {
      expect(createSceneFacade(session.world)).toBe(session.scene);
      await session.scene.addModel({ id: 'cup', asset: 'builtin://cup' });
      expect(session.world.store.has('cup')).toBe(true);
      expect(session.scene.observe().objects[0].physicsRegistered).toBe(true);
      const history=session.world.history.status();
      const viewer=new AgentTools(session.world,{scene:session.scene,profile:'viewer',actor:'reviewer',source:'test'});
      await expect(viewer.call('moveObject',{id:'cup',position:[1,0,0]},{profile:'admin',actor:'forged'}))
        .rejects.toMatchObject({code:'forbidden'});
      expect(session.world.history.status()).toEqual(history);
      await session.world.history.undo();
      expect(session.scene.observe().objects).toHaveLength(0);
      await session.world.history.redo();
      expect(session.scene.observe().objects).toHaveLength(1);
    } finally { session.scene.close(); session.world.dispose(); }
  });
  it('does not reuse a closed facade when its externally owned Runtime is still alive', async () => {
    const session = createSession(null, { environmentFactory: () => createMonumentHall({ loadAssets:false }) });
    await session.world.init();
    let reopened;
    try {
      const original = session.scene;
      expect(session.world.skills.get('verifyScene')).toBeTruthy();
      original.close();
      expect(session.world.skills.get('verifyScene')).toBeUndefined();
      reopened = createSceneFacade(session.world);
      expect(session.world.skills.get('verifyScene')).toBeTruthy();
      expect(reopened).not.toBe(original);
      expect(reopened.observe().objects).toEqual([]);
      expect(() => original.observe()).toThrow('SCENE_CLOSED');
    } finally {
      reopened?.close();
      session.world.dispose();
    }
  });

  it('enforces revision, idempotency, transform and explicit partial batch results', async () => {
    const scene = await openScene({ project });
    try {
      const request = { requestId: 'add_cup', expectedRevision: 0, operations: [{ type: 'add', model: { id: 'cup', asset: 'builtin://cup' } }] };
      const added = await scene.apply(request);
      expect(added).toMatchObject({mutation:'committed',verification:{status:'not-requested'}});
      expect(await scene.apply(request)).toEqual(added);
      expect(scene.observe().objects).toHaveLength(1);
      await expect(scene.apply({ ...request, expectedRevision: 1 })).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
      await expect(scene.apply({ expectedRevision: 0, operations: [{ type: 'remove', id: 'cup' }] })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
      await scene.setTransform({ id: 'cup', transform: { position: [2, 1, 3], quaternion: [0, 1, 0, 0], scale: 2 } });
      expect(scene.observe().objects[0].transform).toEqual({ position: [2, 1, 3], quaternion: [0, 1, 0, 0], scale: 2 });
      const batch = await scene.apply({ operations: [
        { type: 'add', model: { id: 'chair', asset: 'builtin://chair' } },
        { type: 'remove', id: 'missing' }, { type: 'remove', id: 'cup' }
      ] });
      expect(batch.status).toBe('failed');
      expect(batch.value.applied).toHaveLength(1);
      expect(batch.value.notRun).toEqual([2]);
      expect(scene.observe().objects.map(o => o.id)).toEqual(['cup', 'chair']);
      expect(added.verification.status).toBe('not-requested');
      expect(scene.verify([{ id: 'exists', kind: 'object-exists', targetId: 'cup' }]).verification.status).toBe('verified');
    } finally { scene.close(); }
  });
  it('preflights every asset before writing and rejects unsupported capabilities', async () => {
    const scene = await openScene({ project });
    try {
      await expect(scene.apply({ operations: [
        { type: 'add', model: { id: 'cup', asset: 'builtin://cup' } },
        { type: 'add', model: { id: 'missing', asset: 'builtin://missing' } }
      ] })).rejects.toMatchObject({ code: 'ASSET_UNAVAILABLE' });
      expect(scene.observe().objects).toHaveLength(0);
      expect((await scene.setStyle('builtin://toon')).value.status).toBe('deferred');
    } finally { scene.close(); }
  });
  it('lets Agents create declarative models without source execution', async () => {
    const session = createSession(null, { environmentFactory: () => createMonumentHall({ loadAssets: false }) });
    await session.world.init();
    try {
      const response = await session.world.skills.invoke('addSceneModel', { model: { id:'recipe', asset:{ schema:'agentscape.asset-recipe', schemaVersion:1, id:'example/agent', parts:[{id:'body',geometry:{type:'box',size:[1,1,1]}}] } } });
      expect(response.success).toBe(true);
      expect(session.scene.observe().objects[0]).toMatchObject({ id:'recipe', physicsRegistered:false });
      const denied = await session.world.skills.invoke('addSceneModel', { model:{id:'denied',asset:'builtin://cup'} }, {profile:'viewer'});
      expect(denied.success).toBe(false);
    } finally { session.scene.close(); session.world.dispose(); }
  });
  it('tracks verified physical actions and cancellation without accepting concurrent edits', async () => {
    const scene = await openScene({ project: { ...project, objects: [
      { id: 'agent', asset: 'builtin://agent', level: 'physical', transform: { position: [0, 0, 6] } },
      { id: 'cup', asset: 'builtin://cup', level: 'physical', transform: { position: [0, 0, 2] } }
    ] } });
    try {
      const job = scene.interact({ action: 'pickup', actor: 'agent', target: 'cup' });
      await expect(scene.remove({ id: 'cup' })).rejects.toMatchObject({ code: 'SCENE_BUSY' });
      const completed = await finish(scene, job);
      expect(completed.result.verification.status).toBe('verified');
      await expect(scene.remove({ id: 'cup' })).rejects.toMatchObject({ code: 'OBJECT_HELD' });
      await expect(scene.executeSkill('moveObject', { id: 'agent', position: [1, 0, 1] })).rejects.toMatchObject({ code: 'OBJECT_HELD' });
      const navigation = scene.interact({ action: 'navigate', actor: 'agent', position: [8, 0, 8] });
      scene.cancelJob(navigation.id);
      expect((await finish(scene, navigation)).status).toBe('cancelled');
      expect(scene.getJob(navigation.id).result.verification.status).not.toBe('verified');
    } finally { scene.close(); }
  }, 60000);
});

it('separates editor discovery from live observation and reflects runtime capability registration',async()=>{
  const session=createSession(null,{environmentFactory:createBlankWorld});
  await session.world.init();
  const {scene,world}=session;
  try{
    const read=vi.fn(()=>({zone:'nexus'}));
    const available=vi.fn(()=>true);
    const dispose=scene.registerEntity({id:'portal',label:'Portal',read});
    const unregister=scene.registerAction({target:'portal',name:'teleport',available,execute:()=>{}});
    read.mockClear();
    const graph=vi.spyOn(world.sceneGraph,'update');
    const affordances=vi.spyOn(world.affordances,'list');
    const entry=scene.editorView().project.entities.find(item=>item.id==='portal');
    expect(entry).toMatchObject({id:'portal',capabilities:[{name:'teleport',available:false,reason:'LIVE_INSPECTION_REQUIRED'}]});
    expect(read).not.toHaveBeenCalled();
    expect(available).not.toHaveBeenCalled();
    expect(graph).not.toHaveBeenCalled();
    expect(affordances).not.toHaveBeenCalled();
    expect(scene.inspect('portal')).toMatchObject({state:{zone:'nexus'},capabilities:[{name:'teleport',available:true}]});
    expect(read).toHaveBeenCalledOnce();
    expect(available).toHaveBeenCalledOnce();
    unregister();
    expect(scene.editorView().project.entities.find(item=>item.id==='portal').capabilities).toEqual([]);
    dispose();
    expect(scene.editorView().project.entities).toEqual([]);
  }finally{scene.close();world.dispose();}
});

it('invalidates Scene reads and allows cleanup when its Runtime is directly disposed', async () => {
  const {world,scene}=createSession(null,{environmentFactory:createBlankWorld});
  await world.init();
  world.dispose();
  expect(scene.getLifecycleState()).toBe('closed');
  expect(()=>scene.observe()).toThrow('SCENE_CLOSED');
  expect(()=>scene.getRevision()).toThrow('SCENE_CLOSED');
  expect(()=>scene.close()).not.toThrow();
});

it('rejects a late capture instead of reporting a successful result after disposal', async () => {
  const {world,scene}=createSession(null,{environmentFactory:createBlankWorld});
  await world.init();
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const pending=scene.captureProjectState(async()=>{await gate;return {captured:true};});
  try {
    world.dispose();
    release();
    await expect(pending).rejects.toMatchObject({code:'SCENE_CLOSED'});
    expect(scene.getLifecycleState()).toBe('closed');
  } finally {release();await pending.catch(()=>{});scene.close();}
});

it('settles a waiting custom job on direct Runtime disposal without invoking late project callbacks', async () => {
  const {world,scene}=createSession(null,{environmentFactory:createBlankWorld});
  await world.init();
  let release,started;
  const gate=new Promise(resolve=>{release=resolve;});
  const entered=new Promise(resolve=>{started=resolve;});
  const read=vi.fn(()=>({value:0})),verify=vi.fn(()=>true);
  scene.registerEntity({id:'probe',read});
  scene.registerAction({target:'probe',name:'delayed',timeoutMs:null,execute:async()=>{started();await gate;return 1;},verify});
  const job=scene.interact({action:'custom',target:'probe',name:'delayed'});
  const waiter=scene.waitJob(job.id).then(()=> 'resolved',error=>error.code);
  await entered;
  const reads=read.mock.calls.length,revision=world.revision;
  let timer;
  try {
    world.dispose();
    const outcome=await Promise.race([waiter,new Promise(resolve=>{timer=setTimeout(()=>resolve('still-waiting'),80);})]);
    expect(outcome).toBe('SCENE_CLOSED');
    release();await gate;
    await new Promise(resolve=>setImmediate(resolve));
    expect(read).toHaveBeenCalledTimes(reads);
    expect(verify).not.toHaveBeenCalled();
    expect(world.revision).toBe(revision);
  } finally {clearTimeout(timer);release();await waiter;scene.close();}
});

it('quarantines an outstanding custom job promptly when the Runtime faults independently', async () => {
  const {world,scene}=createSession(null,{environmentFactory:createBlankWorld});
  await world.init();
  let release,started;
  const gate=new Promise(resolve=>{release=resolve;});
  const entered=new Promise(resolve=>{started=resolve;});
  const verify=vi.fn(()=>true);
  scene.registerEntity({id:'probe',read:()=>({value:0})});
  scene.registerAction({target:'probe',name:'delayed',timeoutMs:null,execute:async()=>{started();await gate;return 1;},verify});
  const job=scene.interact({action:'custom',target:'probe',name:'delayed'});
  const waiter=scene.waitJob(job.id).catch(error=>({code:error.code}));
  await entered;
  let timer;
  try {
    world.quarantine('EXTERNAL_TEST_FAULT');
    const outcome=await Promise.race([waiter,new Promise(resolve=>{timer=setTimeout(()=>resolve('still-waiting'),80);})]);
    expect(outcome).toMatchObject({status:'quarantined',result:{verification:{status:'unverified'},mutation:'unknown'}});
    expect(scene.getLifecycleState()).toBe('quarantined');
    release();await gate;await new Promise(resolve=>setImmediate(resolve));
    expect(verify).not.toHaveBeenCalled();
    expect(scene.getJob(job.id)).toEqual(outcome);
  } finally {clearTimeout(timer);release();await waiter;scene.close();world.dispose();}
});

it('streams the activation radius from openScene and releases its stream on close', async () => {
  const stream = { update: vi.fn(), dispose: vi.fn() };
  const scene = await openScene({ project, partition: { stream, focusId: 'focus' } });
  try {
    await scene.addModel({ id: 'focus', asset: 'builtin://cup', position: [1, 1, 1] });
    scene.step();
    const [keys] = stream.update.mock.lastCall;
    expect(keys).toHaveLength(81);
    expect(keys[0]).toBe('0,0');
    expect(keys).toContain('-4,0');
    scene.step();
    expect(stream.update.mock.lastCall[0]).toBe(keys);
  } finally { scene.close(); }
  expect(stream.dispose).toHaveBeenCalledTimes(1);
});
