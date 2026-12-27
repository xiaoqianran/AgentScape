import { test, expect } from '@playwright/test';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startServer } from '../../apps/mcp-server/main.mjs';

test('unchanged native project keeps its shader, instances and loop across injection and detach', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/examples/native-scene/');
  await expect(page.getByRole('button', { name: '连接场景', exact: true })).toBeEnabled();
  await page.evaluate(() => {
    const candidate = window.nativeDemo.listNativeScenes()[0];
    const ring = candidate.scene.getObjectByName('NativeShader');
    window.nativeBefore = { candidate, ring, material: ring.material, callback: ring.onBeforeRender,
      exposure: candidate.renderer.toneMappingExposure, canvas: candidate.renderer.domElement };
  });
  await page.getByRole('button', { name: '连接场景', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('已连接');
  await page.getByRole('button', { name: '注入柜子、杯子和 Agent' }).click();
  await expect(page.getByRole('status')).toContainText('已注入 3 个资产', { timeout: 60000 });
  await expect.poll(() => page.evaluate(() => window.nativeDemo.session.world.physics.getPosition('native_cup')[1])).toBeLessThan(.5);
  expect(await page.evaluate(() => {
    const { candidate, ring, material, callback, exposure, canvas } = window.nativeBefore;
    const host = window.nativeDemo.session;
    return {
      mounted: host.world.scene.parent === candidate.scene,
      material: ring.material === material, callback: ring.onBeforeRender === callback,
      instances: candidate.scene.getObjectByName('NativeColumns').count,
      sameCanvas: candidate.renderer.domElement === canvas,
      exposure: candidate.renderer.toneMappingExposure === exposure,
      calls: ring.userData.renderCalls > 1,
      physics: host.scene.observe().objects.every(o => o.physicsRegistered),
    };
  })).toEqual({ mounted: true, material: true, callback: true, instances: 12, sameCanvas: true, exposure: true, calls: true, physics: true });
  await page.getByRole('button', { name: '移除注入层' }).click();
  await expect(page.getByRole('status')).toContainText('原生场景继续运行');
  const calls = await page.evaluate(() => window.nativeBefore.ring.userData.renderCalls);
  await expect.poll(() => page.evaluate(() => window.nativeBefore.ring.userData.renderCalls)).toBeGreaterThan(calls);
  expect(await page.evaluate(() => !!window.nativeBefore.candidate.scene.getObjectByName('AgentScapeRoot'))).toBe(false);
  expect(errors).toEqual([]);
});

test('real MCP HTTP injects into the native browser scene and disconnects when detached', async ({ page, baseURL }) => {
  const root = await mkdtemp(path.join(tmpdir(), 'agentscape-native-mcp-'));
  const token = randomBytes(32).toString('hex');
  let app, client;
  try {
    app = await startServer({ tokens: [{ identity: 'native-owner', token }], root, port: 0,
      dataRoot: path.join(root, 'assets'), studioOrigins: [new URL(baseURL).origin] });
    client = new Client({ name: 'native-scene-test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${app.port}/mcp`),
      { requestInit: { headers: { Authorization: 'Bearer ' + token } } }));
    const call = async (name, args = {}) => {
      const response = await client.callTool({ name, arguments: args });
      return { isError: !!response.isError, ...JSON.parse(response.content[0].text) };
    };
    await page.goto(`/examples/native-scene/?mcpPort=${app.port}`);
    await page.getByRole('button', { name: '连接场景', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('已连接');
    await page.getByLabel('连接本机 MCP').check();
    await expect(page.locator('#bridge-status')).toContainText('MCP 已连接');
    const attached = await call('session_attach');
    expect(attached.worldId).toBe('native-scene');
    const added = await call('scene_add_model', { requestId: randomUUID(),
      model: { id: 'mcp_native_cup', asset: 'builtin://cup', position: [2, 2, 0] } });
    expect(added.isError, JSON.stringify(added)).toBe(false);
    expect((await call('scene_observe')).objects.map(o => o.id)).toEqual(['mcp_native_cup']);
    expect(await page.evaluate(() => {
      const host = window.nativeDemo.session;
      const object = host.world.store.get('mcp_native_cup').object;
      return host.scene.native.scene.getObjectByProperty('uuid', object.uuid) === object;
    })).toBe(true);
    await expect.poll(() => page.evaluate(() => window.nativeDemo.session.world.physics.getPosition('mcp_native_cup')[1])).toBeLessThan(.5);
    expect((await call('scene_add_model', { requestId: randomUUID(),
      model: { id: 'mcp_native_agent', asset: 'builtin://agent', position: [0, 0, 2] } })).isError).toBe(false);
    const job = await call('scene_interact', { requestId: randomUUID(),
      interaction: { actor: 'mcp_native_agent', action: 'navigate', position: [3, 0, 3] } });
    expect(job.isError, JSON.stringify(job)).toBe(false);
    await expect.poll(async () => (await call('scene_job', { jobId: job.id })).status, { timeout: 30000 }).not.toBe('running');
    const completed = await call('scene_job', { jobId: job.id });
    expect(completed.status, JSON.stringify(completed)).toBe('succeeded');
    expect(completed.result.verification.status).toBe('verified');
    const save = await call('scene_save');
    expect(save.isError).toBe(true);
    await page.getByRole('button', { name: '移除注入层' }).click();
    await expect.poll(async () => (await call('scene_observe', { worldSessionId: attached.worldSessionId })).isError).toBe(true);
  } finally {
    await client?.close().catch(() => {});
    await app?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('native overlay survives detach and reattach without replacing host-owned objects', async ({ page }) => {
  await page.goto('/examples/native-scene/');
  await page.getByRole('button', { name: '连接场景', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('已连接');
  await page.getByRole('button', { name: '注入柜子、杯子和 Agent' }).click();
  await expect(page.getByRole('status')).toContainText('已注入 3 个资产', { timeout: 60000 });
  const root = await page.evaluate(async () => {
    const saved = await window.nativeDemo.session.scene.saveOverlay(window.nativeDemo.storage);
    await window.nativeDemo.session.scene.addModel({
      id: 'temporary_overlay_object', asset: 'builtin://chair', position: [0, 0, 0]
    });
    return saved;
  });
  expect(root.kind).toBe('native-overlay');
  await page.getByRole('button', { name: '移除注入层' }).click();
  await expect(page.getByRole('status')).toContainText('原生场景继续运行');
  await page.getByRole('button', { name: '连接场景', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('已连接');
  const restored = await page.evaluate(async root => {
    const session = window.nativeDemo.session;
    await session.scene.restoreOverlay(window.nativeDemo.storage, root);
    return {
      ids: session.scene.observe().objects.map(object => object.id).sort(),
      hostFloor: session.scene.native.scene.getObjectByName('NativeFloor') != null,
      rendererOwned: session.scene.capabilities.ownsRenderer,
      cabinetSource: session.world.assetModule.getManifest('cabinet').source.kind,
      cabinetActions: session.scene.inspect('native_cabinet',{actor:'native_agent'}).actions.map(action=>action.action)
    };
  }, root);
  expect(restored).toEqual({
    ids: ['native_agent', 'native_cabinet', 'native_cup'],
    hostFloor: true,
    rendererOwned: false,
    cabinetSource: 'glb',
    cabinetActions: expect.arrayContaining(['open'])
  });
  // A correctly hashed archive is not a certificate of trusted asset origin.
  // Change only the GLB generator (valid glTF, same geometry), then rewrite
  // its content-addressed dependencies and retain the claimed catalog ID.
  const changed = await page.evaluate(async root=>{
    const {session,storage}=window.nativeDemo;
    const overlay=(await storage.node(root)).data;
    const world=(await storage.node(overlay.world)).data;
    const entries=[];for await(const page of storage.pages(world.assets,'assets')) entries.push(...page);
    const cabinet=entries.find(entry=>entry.id==='cabinet');
    const parts=[];for await(const bytes of storage.resource(cabinet.resource)) parts.push(bytes);
    const bytes=new Uint8Array(await new Blob(parts).arrayBuffer());
    const jsonLength=new DataView(bytes.buffer,bytes.byteOffset).getUint32(12,true);
    const text=new TextDecoder().decode(bytes.subarray(20,20+jsonLength));
    const offset=text.indexOf('AgentScape demo asset generator');
    if(offset<0)throw Error('unexpected fixture');
    bytes[20+new TextEncoder().encode(text.slice(0,offset)).length]=88;
    cabinet.resource=await storage.putResource([bytes],{format:'model/gltf-binary'});
    const packOverlay=async assetsEntries=>{
      const assets=await storage.writePages('assets',assetsEntries);
      const changedWorld=await storage.putNode('world',{...world,assets},[world.entities,assets].filter(Boolean));
      return storage.putNode('native-overlay',{...overlay,world:changedWorld},[changedWorld]);
    };
    const archiveProofAbsent=!Object.hasOwn(cabinet.definition,'verification')&&!Object.hasOwn(cabinet.definition,'compiler');
    const hostFloor=session.scene.native.scene.getObjectByName('NativeFloor');
    await session.scene.restoreOverlay(storage,await packOverlay(entries));
    const manifest=session.world.assetModule.getManifest('cabinet');
    const report=manifest.verification.articulation;
    const part=report.parts.find(part=>part.part==='door');
    const evidence={
      ok:report.ok,physicsRegistered:report.physicsRegistered,tested:report.tested,
      part:part.part,jointType:part.jointType,reversible:part.reversibility.ok,
      actions:part.actions.map(({action,ok,moved,targetReached,settled})=>({action,ok,moved,targetReached,settled}))
    };
    const inspectOpen=()=>{
      const {available,reason}=session.scene.inspect('native_cabinet',{actor:'native_agent'}).actions.find(action=>action.action==='open');
      return {available,reason};
    };
    const far=inspectOpen();
    // A forged proof must not mutate even an already verified live overlay.
    const record=session.world.store.get('native_cabinet');
    const revision=session.scene.getRevision();
    const forged=await packOverlay(entries.map(entry=>entry===cabinet?{
      ...entry,definition:{...entry.definition,verification:{articulation:{ok:true}}}
    }:entry));
    let forgedError;
    try{await session.scene.restoreOverlay(storage,forged);}catch(error){forgedError=error.code;}
    const untouched=session.world.store.get('native_cabinet')===record&&session.scene.getRevision()===revision;
    await session.scene.setTransform({id:'native_agent',transform:{position:[-1.1,0,1.2]}});
    const near=inspectOpen();
    const job=session.scene.interact({action:'invoke',actor:'native_agent',target:'native_cabinet',source:'asset',name:'open',partName:'door',args:{}});
    for(let i=0;i<1200&&session.scene.getJob(job.id).status==='running';i++){
      session.scene.step();
      if(i%12===0)await new Promise(resolve=>setTimeout(resolve,0));else await Promise.resolve();
    }
    const completed=session.scene.getJob(job.id);
    const coordinate=session.world.physics.getArticulationState('native_cabinet','door').coordinate;
    await session.scene.restoreOverlay(storage,root);
    return {source:manifest.source.kind,archiveProofAbsent,evidence,far,near,forgedError,untouched,
      job:completed,coordinate,recovered:session.world.assetModule.getManifest('cabinet').source.kind,
      hostFloorUnchanged:session.scene.native.scene.getObjectByName('NativeFloor')===hostFloor,
      ids:session.scene.observe().objects.map(object=>object.id).sort(),rendererOwned:session.scene.capabilities.ownsRenderer};
  },root);
  expect(changed).toMatchObject({
    source:'compiled',archiveProofAbsent:true,evidence:{ok:true,physicsRegistered:true,tested:1,part:'door',
      jointType:'revolute',reversible:true,actions:[
        {action:'open',ok:true,moved:true,targetReached:true,settled:true},
        {action:'close',ok:true,moved:true,targetReached:true,settled:true}
      ]},
    far:{available:false,reason:'OUT_OF_REACH'},near:{available:true,reason:null},
    forgedError:'WORLD_ASSET_PROOF_UNTRUSTED',untouched:true,
    job:{status:'succeeded',result:{outcome:{verified:true,physicsVerified:true},verification:{status:'verified'}}},
    recovered:'glb',hostFloorUnchanged:true,ids:['native_agent','native_cabinet','native_cup'],rendererOwned:false
  });
  expect(changed.coordinate).toBeCloseTo(-1.35,1);
  await page.getByRole('button', { name: '移除注入层' }).click();
});
test('published native overlay survives browser reload and restores automatically from OPFS and IndexedDB', async ({ page }) => {
  await page.goto('/examples/native-scene/');
  await page.getByRole('button', { name: '连接场景', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('已连接');
  await page.getByRole('button', { name: '注入柜子、杯子和 Agent' }).click();
  await expect(page.getByRole('status')).toContainText('已注入 3 个资产', { timeout: 60000 });
  const savedRoot = await page.evaluate(() => window.nativeDemo.checkpoint.saveLatest());
  expect(savedRoot.kind).toBe('native-overlay');
  const stalePublishRejected = await page.evaluate(async () => {
    try {
      const root = await window.nativeDemo.checkpoint.readLatest();
      await window.nativeDemo.heads.publish(null, root);
      return false;
    } catch (error) { return error.code === 'NATIVE_OVERLAY_HEAD_CONFLICT'; }
  });
  expect(stalePublishRejected).toBe(true);
  await page.reload();
  await page.getByRole('button', { name: '连接场景', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('已连接');
  const restored = await page.evaluate(async () => ({
    root: await window.nativeDemo.checkpoint.readLatest(),
    ids: window.nativeDemo.session.scene.observe().objects.map(o => o.id).sort(),
    floor: !!window.nativeDemo.session.scene.native.scene.getObjectByName('NativeFloor')
  }));
  expect(restored).toEqual({
    root: savedRoot,
    ids: ['native_agent', 'native_cabinet', 'native_cup'],
    floor: true
  });
  await page.getByRole('button', { name: '移除注入层' }).click();
});
test('guided native onboarding saves, reloads and manually restores assets with visible feedback', async ({page}) => {
  await page.goto('/examples/native-scene/');
  await expect(page.getByRole('button',{name:'保存注入层'})).toBeDisabled();
  await expect(page.getByRole('button',{name:'恢复最近存档'})).toBeDisabled();
  await expect(page.getByText('首次使用 · 四步完成')).toBeVisible();
  await page.getByRole('button',{name:'连接场景',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('已连接');
  await expect(page.locator('#overlay-status')).toContainText('尚无已发布存档');
  await page.getByRole('button',{name:'注入柜子、杯子和 Agent'}).click();
  await expect(page.getByRole('status')).toContainText('已注入 3 个资产',{timeout:60000});
  await expect(page.locator('#overlay-status')).toContainText('新增对象尚未保存');
  await page.getByRole('button',{name:'保存注入层'}).click();
  await expect(page.locator('#overlay-status')).toContainText('已保存注入层',{timeout:30000});
  await expect(page.getByRole('button',{name:'恢复最近存档'})).toBeEnabled();
  await page.evaluate(()=>window.nativeDemo.session.scene.addModel({
    id:'unsaved_added_chair',asset:'builtin://chair',position:[0,0,0]
  }));
  await page.getByRole('button',{name:'恢复最近存档'}).click();
  await expect(page.locator('#overlay-status')).toContainText('已恢复最近存档',{timeout:30000});
  expect(await page.evaluate(()=>window.nativeDemo.session.scene.observe().objects.map(o=>o.id).sort()))
    .toEqual(['native_agent','native_cabinet','native_cup']);
  await page.reload();
  await page.getByRole('button',{name:'连接场景',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('已连接');
  await expect(page.getByRole('button',{name:'恢复最近存档'})).toBeEnabled();
  expect(await page.evaluate(()=>window.nativeDemo.session.scene.observe().objects.map(o=>o.id).sort()))
    .toEqual(['native_agent','native_cabinet','native_cup']);
  await page.getByRole('button',{name:'移除注入层'}).click();
  await expect(page.getByRole('button',{name:'保存注入层'})).toBeDisabled();
});

test('guided native restore failure remains visible and preserves the current world',async({page})=>{
  await page.goto('/examples/native-scene/');
  await page.getByRole('button',{name:'连接场景',exact:true}).click();
  await page.getByRole('button',{name:'注入柜子、杯子和 Agent'}).click();
  await expect(page.getByRole('status')).toContainText('已注入 3 个资产',{timeout:60000});
  await page.getByRole('button',{name:'保存注入层'}).click();
  await expect(page.locator('#overlay-status')).toContainText('已保存注入层');
  await page.evaluate(()=>{
    window.nativeDemo.checkpoint.restoreLatest=async()=>{
      throw Object.assign(new Error('TEST_RESTORE_FAILURE'),{code:'TEST_RESTORE_FAILURE'});
    };
  });
  await page.getByRole('button',{name:'恢复最近存档'}).click();
  await expect(page.locator('#overlay-status')).toContainText('恢复失败：TEST_RESTORE_FAILURE');
  expect(await page.evaluate(()=>window.nativeDemo.session.scene.observe().objects.length)).toBe(3);
  await expect(page.getByRole('button',{name:'保存注入层'})).toBeEnabled();
});

test('binds an existing animated native object in place and preserves it after detach', async ({ page }) => {
  await page.goto('/examples/native-scene/');
  await page.getByRole('button', { name: '连接场景', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('已连接');
  expect(await page.evaluate(() => {
    const native = window.nativeDemo.session.scene.native;
    const object = native.scene.getObjectByName('NativeShader');
    const parent = object.parent;
    const material = object.material;
    const position = object.position.toArray();
    const binding = native.bindComponent({ id: 'host-ring', object, semantic: { label: 'Ring' } });
    const observed = window.nativeDemo.session.scene.observe().project.entities.some(entity => entity.id === 'host-ring');
    const retained = object.parent === parent && object.material === material && object.position.toArray().every((value, index) => value === position[index]);
    binding.remove();
    native.bindComponent({ id: 'host-ring', object });
    window.nativeBindingTest = { object, parent, material };
    return observed && retained && object.parent === parent;
  })).toBe(true);
  await page.getByRole('button', { name: '移除注入层' }).click();
  await expect(page.getByRole('status')).toContainText('原生场景继续运行');
  const calls = await page.evaluate(() => window.nativeBindingTest.object.userData.renderCalls);
  await expect.poll(() => page.evaluate(() => window.nativeBindingTest.object.userData.renderCalls)).toBeGreaterThan(calls);
  expect(await page.evaluate(() => window.nativeBindingTest.object.parent === window.nativeBindingTest.parent &&
    window.nativeBindingTest.object.material === window.nativeBindingTest.material)).toBe(true);
});

test('simulates a host-imported GLB and keeps it in the native scene after detach', async ({ page }) => {
  await page.goto('/examples/native-scene/');
  await page.getByRole('button', { name: '连接场景', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('已连接');
  await page.evaluate(async () => {
    const host = window.nativeDemo.session;
    const object = await host.world.assetModule.loader.gltfLoader.loadScene('/assets/cabinet.glb');
    object.position.set(2, 3, 0);
    host.scene.native.scene.add(object);
    const binding = host.scene.native.bindComponent({ id: 'host-glb', object,
      semantic: { label: 'Host GLB', read: () => ({ pushes: object.userData.pushes || 0 }) },
      physics: { body: 'dynamic', mass: 1, colliders: [{ shape: 'box', halfExtents: [.2, .2, .2] }] },
      actions: [{ name: 'push', execute: () => {
        if (!host.world.physics.applyImpulse('host-glb', [2, 0, 0])) throw new Error('IMPULSE_FAILED');
        object.userData.pushes = (object.userData.pushes || 0) + 1;
      }, verify: ({ before, after }) => after.pushes === before.pushes + 1 }],
    });
    window.nativePhysicalTest = { object, binding, scene: host.scene.native.scene };
  });
  await expect.poll(() => page.evaluate(() => window.nativePhysicalTest.object.position.y), { timeout: 15000 }).toBeLessThan(.35);
  expect(await page.evaluate(() => window.nativePhysicalTest.object.position.y)).toBeGreaterThan(.15);
  const initialX = await page.evaluate(() => window.nativePhysicalTest.object.position.x);
  const action = await page.evaluate(async () => {
    const scene = window.nativeDemo.session.scene;
    const discovered = scene.inspect('host-glb').actions.some(item => item.name === 'push');
    const job = scene.interact({ action: 'custom', target: 'host-glb', name: 'push' });
    const result = await scene.waitJob(job.id);
    return { discovered, status: result.status, verification: result.result.verification.status };
  });
  expect(action).toEqual({ discovered: true, status: 'succeeded', verification: 'verified' });
  await expect.poll(() => page.evaluate(() => window.nativePhysicalTest.object.position.x)).toBeGreaterThan(initialX + .1);
  await page.getByRole('button', { name: '移除注入层' }).click();
  expect(await page.evaluate(() => window.nativePhysicalTest.object.parent === window.nativePhysicalTest.scene)).toBe(true);
});

test('host-driven kinematic platform interacts with a dynamic native object', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/examples/native-scene/');
  await page.getByRole('button', { name: '连接场景', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('已连接');
  await page.evaluate(() => {
    const host = window.nativeDemo.session;
    const scene = host.scene.native.scene;
    const platform = new scene.constructor();
    const box = new scene.constructor();
    platform.position.set(20, 5, 0);
    box.position.set(20, 7, 0);
    scene.add(platform, box);
    const platformBinding = host.scene.native.bindComponent({ id: 'browser-platform', object: platform,
      physics: { body: 'kinematic', colliders: [{ shape: 'box', halfExtents: [1, .1, 1] }] } });
    const boxBinding = host.scene.native.bindComponent({ id: 'browser-box', object: box,
      physics: { body: 'dynamic', colliders: [{ shape: 'box', halfExtents: [.2, .2, .2] }] } });
    window.kinematicTest = { platform, box, platformBinding, boxBinding };
  });
  await expect.poll(() => page.evaluate(() => window.kinematicTest.box.position.y), { timeout: 10000 }).toBeLessThan(5.4);
  expect(await page.evaluate(() => window.kinematicTest.box.position.y)).toBeGreaterThan(5.2);
  await page.evaluate(() => { window.kinematicTest.platform.position.x += 5; });
  await expect.poll(() => page.evaluate(() => window.kinematicTest.box.position.y), { timeout: 10000 }).toBeLessThan(4.5);
  expect(await page.evaluate(() => {
    const { platform, platformBinding, boxBinding } = window.kinematicTest;
    const scene = window.nativeDemo.session.scene.native.scene;
    platformBinding.remove();
    boxBinding.remove();
    return platform.parent === scene;
  })).toBe(true);
  expect(errors).toEqual([]);
});
