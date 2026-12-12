import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

if(process.env.AGENTSCAPE_DECODER_FIXTURES) test('decode Draco geometry and Basis KTX2 texture from an offline snapshot',async({page})=>{
  const read=async name=>(await readFile(resolve(process.env.AGENTSCAPE_DECODER_FIXTURES,name))).toString('base64');
  const resources={
    cube:{mime:'application/octet-stream',base64:await read('as-cube.drc')},
    texture:{mime:'image/ktx2',base64:await read('as-etc1s.ktx2')}
  };
  const source=`
    import {DRACOLoader} from 'three/addons/loaders/DRACOLoader.js';
    import {KTX2Loader} from 'three/addons/loaders/KTX2Loader.js';
    export async function createProject({THREE,onDispose,resource}) {
      const renderer=onDispose(new THREE.WebGLRenderer());
      const draco=onDispose(new DRACOLoader()),ktx=onDispose(new KTX2Loader().detectSupport(renderer));
      const geometry=onDispose(await draco.loadAsync(resource('cube')));
      const texture=onDispose(await ktx.loadAsync(resource('texture')));
      return {scene:new THREE.Scene(),camera:new THREE.PerspectiveCamera(),renderer,
        setup({scene}){scene.registerEntity({id:'decode',read:()=>({
          indices:geometry.index.count,width:texture.image.width,mips:texture.mipmaps.length
        })})}};
    }`;
  await page.goto('/examples/code-project/');
  await page.waitForFunction(()=>window.codeProjectDemo);
  const saved=await page.evaluate(async project=>{
    await window.codeProjectDemo.open(project);
    return (await window.codeProjectDemo.session.save()).value;
  },{schema:'agentscape.code-project',schemaVersion:1,id:'decode',name:'decode',resources,source});
  await page.context().setOffline(true);
  const result=await page.evaluate(async project=>{
    await window.codeProjectDemo.open(project);
    const {scene}=window.codeProjectDemo.session;
    const result=scene.inspect('decode').state;
    window.codeProjectDemo.session.close();
    return result;
  },saved);
  expect(result.indices).toBe(36);
  expect(result.width).toBeGreaterThan(0);
  expect(result.mips).toBeGreaterThan(0);
});

test('Studio template supports source-only imports and saving the first snapshot', async({page})=>{
  await page.goto('/studio/?page=world');
  await page.getByRole('button',{name:'代码世界',exact:true}).click();
  await page.locator('.code-project-libraries summary').click();
  await page.getByRole('button',{name:'新建轨迹与粒子示例'}).click();
  await page.locator('.code-project-run').click();
  await expect(page.locator('.studio-code-project-viewport canvas')).toBeVisible();
  await page.getByRole('button',{name:'保存世界状态',exact:true}).click();
  await expect(page.getByLabel('项目文件列表')).toContainText('agentscape-libs/meshline.js');
});

test('camera, effects, controls, state, AI, asset loaders and offline decoder initialization',async({page})=>{
  await page.goto('/examples/code-project/');
  await page.waitForFunction(()=>window.codeProjectDemo);
  const source=`
    import CameraControls from 'camera-controls';
    import { EffectComposer, RenderPass } from 'postprocessing';
    import CustomShaderMaterial from 'three-custom-shader-material/vanilla';
    import { Pane } from 'tweakpane';
    import { Vehicle } from 'yuka';
    import { createMachine, createActor } from 'xstate';
    import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
    import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
    import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
    import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
    import { VRMLoaderPlugin } from '@pixiv/three-vrm';
    export async function createProject({THREE,onDispose,container}) {
      const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
      const renderer=onDispose(new THREE.WebGLRenderer());
      container.appendChild(renderer.domElement);
      CameraControls.install({THREE});
      const controls=onDispose(new CameraControls(camera,renderer.domElement));
      const composer=onDispose(new EffectComposer(renderer));
      composer.addPass(new RenderPass(scene,camera));
      const material=onDispose(new CustomShaderMaterial({baseMaterial:THREE.MeshBasicMaterial}));
      scene.add(new THREE.Mesh(onDispose(new THREE.BoxGeometry()),material));
      const pane=onDispose(new Pane({container}));
      pane.addBinding(material,'opacity',{min:0,max:1});
      const vehicle=new Vehicle();
      vehicle.velocity.x=1;vehicle.update(0.1);
      const actor=createActor(createMachine({initial:'ready',states:{ready:{}}})).start();
      onDispose(()=>actor.stop());
      const draco=onDispose(new DRACOLoader().preload());
      const ktx=onDispose(new KTX2Loader().detectSupport(renderer));
      await Promise.all([draco.decoderPending,ktx.init(),MeshoptDecoder.ready]);
      const gltf=new GLTFLoader().setDRACOLoader(draco).setKTX2Loader(ktx).setMeshoptDecoder(MeshoptDecoder);
      gltf.register(parser=>new VRMLoaderPlugin(parser));
      const asset=await gltf.parseAsync('{"asset":{"version":"2.0"},"scenes":[{}],"scene":0}','');
      return {scene,camera,renderer,render(){composer.render();},update({dt}){controls.update(dt)},
        setup({scene:api}){api.registerEntity({id:'probe',read:()=>({
          status:actor.getSnapshot().value,x:vehicle.position.x,loaded:asset.scene instanceof THREE.Object3D
        })})}};
    }`;
  const result=await page.evaluate(async source=>{
    const demo=window.codeProjectDemo;
    await demo.open({schema:'agentscape.code-project',schemaVersion:1,id:'probe',name:'probe',source});
    demo.session.frame(0);
    const state=demo.session.scene.inspect('probe').state;
    demo.session.close();
    return state;
  },source);
  expect(result).toMatchObject({loaded:true,status:'ready'});
  expect(result.x).toBeGreaterThan(0);
  await expect(page.locator('#world canvas')).toHaveCount(0);
});

test('Studio shows searchable module paths, imports a folder and replaces the active canvas',async({page})=>{
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/studio/?page=world');
  await page.getByRole('button',{name:'代码世界',exact:true}).click();
  const panel=page.locator('.code-project-libraries');
  await panel.locator('summary').click();
  await panel.getByRole('searchbox').fill('extras/trail');
  await expect(panel.locator('code')).toHaveText('agentscape3d-extras/trail');
  await panel.locator('summary').click();
  await page.locator('input[webkitdirectory]').first().setInputFiles(resolve('examples/code-project/extension-orbit'));
  await expect(page.getByLabel('项目文件列表')).toContainText('main.js');
  const run=page.locator('.code-project-run'),canvas=page.locator('.studio-code-project-viewport canvas');
  await run.click();
  await expect(canvas).toBeVisible();
  const original=await canvas.elementHandle();
  const initial=await canvas.screenshot();
  await expect.poll(async()=>initial.equals(await canvas.screenshot())).toBe(false);
  await run.click();
  await expect.poll(()=>original.evaluate(el=>el.isConnected)).toBe(false);
  await expect(canvas).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('offline extras draw, expose live actions, and reopen from embedded modules', async ({page})=>{
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&/Shader Error|GL_INVALID|WebGLProgram/.test(m.text()))errors.push(m.text());});
  const source=await readFile('examples/code-project/extension-orbit/main.js','utf8');
  await page.goto('/examples/code-project/');
  await page.waitForFunction(()=>window.codeProjectDemo);
  const saved=await page.evaluate(async source=>{
    const demo=window.codeProjectDemo;
    await demo.open({schema:'agentscape.code-project',schemaVersion:1,id:'orbit',name:'Orbit',entry:'main.js',source});
    const {scene,playback}=demo.session;
    await playback.control({command:'pause'});
    await playback.control({command:'step',steps:24});
    const job=scene.interact({action:'custom',target:'orbit',name:'setSpeed',args:{speed:2}});
    await scene.waitJob(job.id);
    const state=scene.inspect('orbit').state;
    const project=(await scene.save()).value;
    return {state,project};
  },source);
  expect(saved.state).toMatchObject({speed:2,trail:true,hit:true});
  expect(saved.state.particles).toBeGreaterThan(0);
  expect(Object.keys(saved.project.files)).toHaveLength(7);
  await expect(page.locator('#world canvas')).toHaveCount(1);
  await page.context().setOffline(true);
  const state=await page.evaluate(async project=>{
    const demo=window.codeProjectDemo;
    await demo.open(project);
    const state=demo.session.scene.inspect('orbit').state;
    demo.session.close();
    return state;
  },saved.project);
  expect(state.speed).toBe(2);
  expect(state.angle).toBeCloseTo(saved.state.angle);
  await expect(page.locator('#world canvas')).toHaveCount(0);
  expect(errors).toEqual([]);
});
