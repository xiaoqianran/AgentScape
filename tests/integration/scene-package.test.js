import { it, expect, vi } from 'vitest';
import { bindSceneControls } from '../../apps/studio/ui/bindSceneControls.js';
import { openScene } from '../../application/scene/SceneFacade.js';
import { exportRuntimeState, exportScenePackage, importScenePackageInto, openScenePackage } from '../../application/scene/ScenePackage.js';
import { createAssetModule } from '../../modules/asset/AssetModule.js';
import { createHeadlessGLTFLoader } from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import { installHeadlessAssetIO } from '../../apps/mcp-server/HeadlessAssetIO.js';

it('carries real resource bytes into a fresh asset store and preserves the old world on failed import', async () => {
  installHeadlessAssetIO();
  const assets = () => createAssetModule({ gltfLoader: createHeadlessGLTFLoader(), manifestStore: null, libraryStore: null });
  const firstAssets = assets();
  const imported = await firstAssets.importRecipe({ schema: 'agentscape.asset-recipe', schemaVersion: 1, id: 'example/cube', parts: [{ id: 'cube', geometry: { type: 'box', size: [1, 1, 1] } }] });
  const physical = await firstAssets.importRecipe({ schema: 'agentscape.asset-recipe', schemaVersion: 1, id: 'example/physical',
    parts: [{ id: 'body', geometry: { type: 'box', size: [1, 1, 1] }, position: [0, 0.5, 0] }],
    capabilities: { level: 'physical', physics: { body: 'fixed', colliders: [{ shape: 'box', halfExtents: [0.5, 0.5, 0.5], translation: [0, 0.5, 0] }] } } });
  const scene = await openScene({ assetModule: firstAssets, project: { schema: 'agentscape.scene-project', schemaVersion: 1, name: 'Portable', environment: { type: 'builtin', id: 'monument-hall' }, objects: [{ id: 'cube', asset: imported.asset, level: 'visual' }] } });
  let restored;
  let importedInto;
  try {
    await scene.addModel({ id: 'body', asset: physical.asset, level: 'physical', position: [3, 0, 0] });
    const anchor = {click:vi.fn()};
    vi.stubGlobal('document', {createElement:()=>anchor});
    let bundle;
    try {
      const controls = bindSceneControls({ scene, world:{
        environment:{id:'monument-hall'}, history:{status:()=>({})}, events:{on:()=>{}}
      }, sceneStore:{}, editor:{}, environmentDefinition:{id:'monument-hall'} });
      try {
        expect(controls.exportOptions().portable).toBe(true);
        await controls.exportScene('project');
        expect(anchor.download).toBe('agentscape-monument-hall.project.json');
        expect(anchor.click).toHaveBeenCalledOnce();
        bundle = await (await fetch(anchor.href)).json();
      } finally { controls.dispose(); }
    } finally { vi.unstubAllGlobals(); }
    expect(bundle.assets[0].bytes.length).toBeGreaterThan(0);
    expect(bundle.snapshot).toMatchObject({
      schema:'agentscape.scene',schemaVersion:1,assets:[],
      metadata:{environment:'monument-hall'},
      objects:[
        {id:'cube',transform:{scale:[1,1,1]}},
        {id:'body',transform:{position:[3,0,0]}}
      ]
    });
    const freshAssets = assets();
    restored = await openScenePackage(JSON.stringify(bundle), { assetModule: freshAssets });
    expect(restored.observe().objects[0]).toMatchObject({ id: 'cube', physicsRegistered: false });
    expect(restored.observe().objects[1]).toMatchObject({ id: 'body', physicsRegistered: true });
    expect(freshAssets.registry.has(imported.manifest.id)).toBe(true);
    importedInto = await openScene({ project: { schema: 'agentscape.scene-project', schemaVersion: 1, name: 'Target', environment: { type: 'builtin', id: 'monument-hall' }, objects: [] } });
    await importedInto.importProject(bundle);
    expect(importedInto.observe().objects).toHaveLength(2);
    const corrupt = structuredClone(bundle); corrupt.assets[0].bytes = 'AAAA';
    await expect(openScenePackage(corrupt)).rejects.toThrow('PROJECT_INTEGRITY_MISMATCH');
    expect(scene.observe().objects).toHaveLength(2);
  } finally { scene.close(); restored?.close(); importedInto?.close(); }
});

it('rejects a 33rd asset before fetching any bytes',async()=>{
 const world={serialize:()=>({assets:Array.from({length:33},()=>({}))})};
 await expect(exportRuntimeState(world)).rejects.toThrow('RESOURCE_LIMIT');
});

it('keeps optional runtime data when checking the portable snapshot',async()=>{
  const snapshot={
    schema:'agentscape.scene',schemaVersion:1,assets:[],
    metadata:{environment:'monument-hall',name:'Dormant',savedAt:'2026-01-01T00:00:00Z',generator:'AgentScape/test'},
    extensions:{'example.notes':{version:1,required:false,state:{note:'saved'}}},
    objects:[{id:'cup1',assetId:'cup',active:false,state:{},
      transform:{position:[0,0,0],quaternion:[0,0,0,1],scale:[1,1,1]},
      articulation:[{partName:'lid',position:[0,0,0],quaternion:[0,0,0,1]}]}]
  };
  const world={serialize:()=>structuredClone(snapshot),environment:{id:'monument-hall'},
    assetModule:{getManifest:()=>({capabilityLevel:'physical'})}};
  const bundle=await exportScenePackage(world);
  expect(bundle.snapshot).toEqual(snapshot);
  snapshot.objects[0].transform.scale=[1,1];
  await expect(exportScenePackage(world)).rejects.toThrow();
});

it('enforces the input byte limit before parsing an import into an existing world',async()=>{
  const oversized=' '.repeat(96*1024*1024+1);
  await expect(importScenePackageInto(null,oversized)).rejects.toThrow('DOCUMENT_LIMIT');
});
