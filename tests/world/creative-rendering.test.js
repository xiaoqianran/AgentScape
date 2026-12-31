import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {creativeEnvironmentEntries} from '../../modules/rendering/creative/environmentEntries.js';
import {it,expect,vi} from 'vitest';
import * as THREE from 'three';
import {HDRLoader} from 'three/addons/loaders/HDRLoader.js';
import {creativeRenderEntries} from '../../modules/rendering/creative/recipeEntries.js';
import {StyleSystem} from '../../modules/rendering/style/StyleSystem.js';
import {resolveStylePack} from '../../modules/rendering/style/StylePack.js';
import {RenderingSystem} from '../../modules/world/runtime/systems/RenderingSystem.js';
import {parseScenePresentation,ScenePresentation,PRESENTATION_HDRI_PRESETS} from '../../modules/world/runtime/ScenePresentation.js';
import {EventBus} from '../../foundation/EventBus.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';

const recipes=creativeRenderEntries.filter(entry=>entry.kind==='recipe');
const sky=creativeRenderEntries.find(entry=>entry.kind==='effect');

it('publishes plain serializable data with valid existing presentation and style contracts',()=>{
  expect(JSON.parse(JSON.stringify(creativeRenderEntries))).toEqual(creativeRenderEntries);
  for(const entry of recipes){
    expect(resolveStylePack(entry.stylePack).material.preserveOriginal).toBe(true);
    expect(parseScenePresentation(entry.presentation).environment.preset).not.toBe('none');
  }
  expect(parseScenePresentation(sky.presentation).cloudPreset).toBe('cloud-lab-cumulus');
});

it.each(recipes)('applies $id with real local HDR samples and preserves object-authored PBR',async entry=>{
  const scene=new THREE.Scene(),events=new EventBus();
  const renderer={backend:{isWebGLBackend:true},domElement:{remove(){}},shadowMap:{},setPixelRatio(){},setSize(){},render(){},dispose(){},compileAsync:vi.fn(async stage=>stage.updateMatrixWorld(true))};
  const environmentLoader={loadAsync:async url=>{
    const bytes=await readFile(new URL('../../public'+url,import.meta.url));
    const hdr=new HDRLoader().parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
    expect(hdr.width).toBe(1024);expect(hdr.height).toBe(512);
    expect(hdr.data.length).toBeGreaterThan(1000);
    return new THREE.DataTexture(hdr.data,hdr.width,hdr.height,THREE.RGBAFormat,hdr.type);
  }};
  const rendering=new RenderingSystem({container:{clientWidth:800,clientHeight:400,appendChild(){}},scene,events,
    rendererFactory:async()=>({renderer,info:{backend:'webgl2'}}),controlsFactory:()=>({target:new THREE.Vector3(),update(){},dispose(){}}),environmentLoader});
  const styles=new StyleSystem({scene,events,getRenderer:()=>renderer,getCamera:()=>rendering.camera});
  rendering.attachStyleSystem(styles);
  const presentation=new ScenePresentation(scene,(state,camera)=>rendering.setPresentation(state,camera));
  const material=new THREE.MeshPhysicalMaterial({color:'#a58a55',roughness:0.15,metalness:0.9,clearcoat:0.65});
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(),material);scene.add(mesh);
  try{
    await rendering.init();
    rendering.applyEnvironment({rendering:{background:0x123456}});
    expect((await styles.set(entry.stylePack)).status).toBe('applied');
    presentation.replace(entry.presentation);
    expect(await rendering.environmentTask).toBe(true);
    expect(scene.environment.isDataTexture).toBe(true);
    expect(scene.environmentIntensity).toBe(entry.presentation.environment.intensity);
    if(entry.presentation.environment.background) expect(scene.background).toBe(scene.environment);
    else expect(scene.background.getHexString()).toBe(entry.stylePack.scene.background.slice(1));
    expect(scene.fog.color.getHexString()).toBe(entry.stylePack.scene.fog.color.slice(1));
    expect(renderer.toneMappingExposure).toBe(entry.stylePack.postprocessing.exposure);
    expect(mesh.material).toBe(material);
    expect(material.roughness).toBe(0.15);expect(material.metalness).toBe(0.9);expect(material.clearcoat).toBe(0.65);
    expect(scene.getObjectByName('AgentScapePresentation').children.map(light=>light.intensity)).toEqual(entry.presentation.lights.map(light=>light.intensity));
    // Stage compiler was invoked but this unit harness does not render pixels.
    expect(renderer.compileAsync).toHaveBeenCalledTimes(1);
    const disposed=vi.fn();material.addEventListener('dispose',disposed);
    styles.clear();expect(mesh.material).toBe(material);expect(disposed).not.toHaveBeenCalled();
  }finally{presentation.dispose();styles.dispose();rendering.dispose();mesh.geometry.dispose();material.dispose();}
});

it('saves and restores a recipe and cloud selection without changing simulation facts',async()=>{
 const scene=await openScene({project:{schema:'agentscape.scene-project',schemaVersion:1,name:'Creative render',environment:{type:'builtin',id:'monument-hall'},objects:[{id:'cup',asset:'builtin://cup',level:'physical'}]}});
 let reopened;
 try{
  const facts=scene.observe().objects;
  const entry=recipes[0];
  expect((await scene.setStyle(entry.stylePack)).value.status).toBe('deferred');
  expect((await scene.apply({operations:[{type:'setPresentation',presentation:{...entry.presentation,...sky.presentation}}]})).status).toBe('succeeded');
  expect(scene.observe().cloudDisplay).toBe('not-rendered');
  expect(scene.observe().objects).toEqual(facts);
  await scene.keyframes({operation:'replace',tracks:[{kind:'environment',id:'sky-test',keyframes:[{tick:0,value:{weather:'clear',daylight:1,cloudSeed:19}},{tick:120,value:{weather:'storm',daylight:.5,cloudSeed:42,wind:[1,0,0]}}]}]});
  await scene.keyframes({operation:'seek',tick:120});
  const world=managedHostWorld(scene);
  expect(world.presentation.cloudWeather.clouds).toMatchObject({seed:42,coverage:.94});
  const bundle=(await scene.save()).value;
  expect(bundle.style.id).toBe(entry.stylePack.id);
  expect(bundle.snapshot.presentation.cloudPreset).toBe(sky.presentation.cloudPreset);
  reopened=await openScenePackage(JSON.stringify(bundle));
  expect(reopened.observe()).toMatchObject({style:entry.stylePack,presentation:{...entry.presentation,...sky.presentation},cloudDisplay:'not-rendered'});
  expect(reopened.observe().objects[0].physicsRegistered).toBe(true);
 }finally{reopened?.close();scene.close();}
},30000);

it('validates sourced HDRI bytes and derives trusted presets without a second allowlist',async()=>{
 for(const entry of creativeEnvironmentEntries){
  expect(PRESENTATION_HDRI_PRESETS[entry.preset]).toBe(entry.resource.url);
  expect(parseScenePresentation({environment:{preset:entry.preset}}).environment.preset).toBe(entry.preset);
  const bytes=await readFile(new URL('../../public'+entry.resource.url,import.meta.url));
  expect(bytes.length).toBe(entry.resource.bytes);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(entry.resource.sha256);
  expect(createHash('md5').update(bytes).digest('hex')).toBe(entry.resource.sourceMd5);
  const hdr=new HDRLoader().parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  expect([hdr.width,hdr.height]).toEqual(entry.resource.dimensions);
 }
 expect(()=>parseScenePresentation({environment:{preset:'https://untrusted.invalid/sky.hdr'}})).toThrow();
});
it.each(creativeEnvironmentEntries)('restores $preset as the installed local HDRI with no headless renderer',async entry=>{
 const scene=await openScene({project:{schema:'agentscape.scene-project',schemaVersion:1,name:'Sky study',environment:{type:'builtin',id:'monument-hall'},objects:[]}});
 let reopened;
 try{
  const recipe=recipes.find(r=>r.presentation.environment.preset===entry.preset);
  await scene.setStyle(recipe.stylePack);
  await scene.apply({operations:[{type:'setPresentation',presentation:recipe.presentation}]});
  const bundle=(await scene.save()).value;
  reopened=await openScenePackage(bundle);
  expect(reopened.observe().presentation.environment).toEqual(recipe.presentation.environment);
  expect(managedHostWorld(reopened).rendering).toBeFalsy();
 }finally{reopened?.close();scene.close();}
},30000);
