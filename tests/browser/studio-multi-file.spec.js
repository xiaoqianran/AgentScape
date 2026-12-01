import { test, expect } from '@playwright/test';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startServer } from '../../apps/mcp-server/main.mjs';
import { projectTemplate } from '../../apps/studio/code-project/projectTemplate.js';

const source = `import { motionRate, hue } from './lib/motion.js';
import text from './shaders/pulse.glsl';
` + projectTemplate
  .replace('read: () => ({ speed })', 'read: () => ({ speed, motionRate, hue, text })')
  .replace('sculpture.rotation.y += dt * speed;', 'sculpture.rotation.y += dt * speed * motionRate;');
const helper = `import { Color } from 'three';
export const motionRate = 1;
export const hue = new Color('#ff0000').getHexString();`;

// The button schedules an async save; wait for its persisted completion before MCP reads or reload.
async function saveWorldAndWait(page) {
  const button=page.getByRole('button',{name:'保存世界状态',exact:true});
  await button.click();
  await expect(page.locator('.code-project-editor output').first()).toHaveText('世界状态已保存到本机');
  await expect(button).toBeEnabled();
}

test('Studio and MCP jointly edit native multi-file JS/GLSL projects and recover the saved world',async({page,baseURL})=>{
 const root=await mkdtemp(path.join(tmpdir(),'studio-multi-file-'));
 const token=randomBytes(32).toString('hex');
 let server,client;const errors=[];page.on('pageerror',error=>errors.push(error.message));
 try {
  server=await startServer({tokens:[{identity:'multi-file-test',token}],root,port:0,
    dataRoot:path.join(root,'assets'),studioOrigins:[new URL(baseURL).origin]});
  client=new Client({name:'multi-file-test',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.port}/mcp`),{
   requestInit:{headers:{Authorization:'Bearer '+token}}
  }));
  const call=async(name,operation,args={})=>{
   const response=await client.callTool({name,arguments:{...(operation?{operation}:{}),...args}});
   const value=JSON.parse(response.content[0].text);
   expect(response.isError,JSON.stringify(value)).toBeFalsy();
   return value;
  };
  await page.goto(`/studio/?page=world&mcpPort=${server.port}`);
  await expect(page.locator('#runtime-status')).toHaveAttribute('data-state','ready',{timeout:60000});
  await expect.poll(async()=>{
   try { const response=await client.callTool({name:'session_attach',arguments:{}});return !response.isError; }
   catch{return false;}
  }).toBe(true);

  await call('studio_project','create',{name:'多文件Studio',source,requestId:randomUUID()});
  await call('studio_files','file',{action:'create',path:'lib/motion.js',content:helper,expectedRevision:1,requestId:randomUUID()});
  await call('studio_files','file',{action:'create',path:'shaders/pulse.glsl',content:'vec3 tint = vec3(1.0);',expectedRevision:2,requestId:randomUUID()});
  await expect(page.getByLabel('项目文件列表')).toContainText('lib/motion.js');
  await expect(page.getByLabel('项目文件列表')).toContainText('shaders/pulse.glsl');
  await expect(page.getByRole('button',{name:'审阅后批准本版本'})).toHaveCount(0);
  await call('studio_project','run',{requestId:randomUUID()});
  const canvas=page.locator('.studio-code-project-viewport canvas');
  await expect(canvas).toBeVisible();
  // The vision evaluator receives real pixels via the existing Studio MCP bridge.
  const visual=await call('scene_capture','capture',{expectedRevision:3});
  expect(visual).toMatchObject({status:'captured',revision:3,mime:'image/jpeg'});
  expect(visual.width).toBeGreaterThan(100);
  expect(visual.width).toBeLessThanOrEqual(768);
  expect(visual.height).toBeLessThanOrEqual(432);
  const image=Buffer.from(visual.imageBase64,'base64');
  expect(image.length).toBeGreaterThan(1000);
  const pixels=await sharp(image).stats();
  expect(Math.max(...pixels.channels.slice(0,3).map(channel=>channel.stdev))).toBeGreaterThan(2);
  const inspected=await call('scene_query','inspect',{expectedRevision:3,limit:64});
  expect(inspected.status).toBe('inspected');
  expect(inspected.counts.meshes).toBeGreaterThan(0);
  // Choose a measured native subtree, not a guessed semantic entity ID.
  const child=inspected.children.find(item=>item.type==='Mesh');
  const measured=child?await call('scene_query','inspect',{expectedRevision:3,nodePath:child.nodePath}):inspected;
  expect(measured.boundsComplete).toBe(true);
  const searched=await call('scene_query','search',{expectedRevision:3,expectedRuntimeId:inspected.runtimeId,
    expectedSceneRevision:measured.sceneRevision,query:'Mesh',visibleOnly:true,limit:8});
  expect(searched.items.some(item=>item.type==='Mesh')).toBe(true);
  const match=searched.items.find(item=>item.type==='Mesh');
  const batch=await call('scene_query','inspect_batch',{expectedRevision:3,expectedRuntimeId:inspected.runtimeId,
    expectedSceneRevision:searched.sceneRevision,nodePaths:[match.nodePath],includeMaterials:true,includeLights:true,visibility:true});
  expect(batch).toMatchObject({status:'batch-inspected',count:1});
  expect(batch.results[0].materials.items.length).toBeGreaterThan(0);
  const suggestions=await call('scene_capture','suggest_views',{expectedRevision:3,expectedRuntimeId:inspected.runtimeId,
    expectedSceneRevision:batch.sceneRevision,nodePath:match.nodePath,candidateLimit:2,
    directions:[[1,.5,1],[-1,.5,1]]});
  expect(suggestions.best).toMatchObject({rank:1,view:{nodePath:match.nodePath}});
  const staleSearch=await client.callTool({name:'scene_query',arguments:{operation:'search',expectedRevision:3,
    expectedRuntimeId:inspected.runtimeId,expectedSceneRevision:batch.sceneRevision+1,query:'Mesh'}});
  expect(staleSearch.isError).toBe(true);
  expect(JSON.parse(staleSearch.content[0].text).code).toBe('NATIVE_INSPECT_SCENE_CONFLICT');
  const focused=await client.callTool({name:'scene_capture',arguments:{operation:'capture',expectedRevision:3,imageMode:'mcp',
    view:{nodePath:measured.node.nodePath,direction:[1,.65,1],padding:1.12}}});
  expect(focused.isError,focused.content[0].text).toBeFalsy();
  const meta=JSON.parse(focused.content[0].text);
  expect(meta).toMatchObject({status:'captured',revision:3,renderMode:'direct'});
  expect(meta).not.toHaveProperty('imageBase64');
  expect(focused.content[1]).toMatchObject({type:'image',mimeType:'image/jpeg'});
  expect(Buffer.from(focused.content[1].data,'base64').length).toBeGreaterThan(1000);
  expect((await call('scene_query','inspect',{expectedRevision:3})).camera).toEqual(inspected.camera);
  const paused=await call('scene_timeline',null,{expectedRevision:3,expectedRuntimeId:inspected.runtimeId,command:'pause'});
  expect(paused.paused).toBe(true);
  await page.locator('.code-project-section > summary').filter({hasText:'时间控制与导出'}).click();
  await expect(page.getByRole('button',{name:'恢复世界时间',exact:true})).toBeEnabled();
  const reviewed=await call('scene_query','inspect',{expectedRevision:3,nodePath:measured.node.nodePath,includeMaterials:true,visibility:true});
  expect(reviewed.materials.items.length).toBeGreaterThan(0);
  expect(reviewed.visibility.samples).toBeLessThanOrEqual(49);
  const isolated=await call('scene_capture','capture',{expectedRevision:3,expectedRuntimeId:inspected.runtimeId,isolateNodePath:measured.node.nodePath});
  expect(isolated.isolation.nodePath).toBe(measured.node.nodePath);
  expect(isolated.playback.frames).toBe(paused.frames);
  expect(isolated.playback.simulation.tick).toBe(paused.simulation.tick);
  const stepped=await call('scene_timeline',null,{expectedRevision:3,command:'step',steps:60});
  expect(stepped.frames-paused.frames).toBe(60);
  expect(stepped.simulation.tick-paused.simulation.tick).toBe(60);
  expect(stepped.elapsedSeconds-paused.elapsedSeconds).toBeCloseTo(1,8);
  await page.getByRole('button',{name:'恢复世界时间',exact:true}).click();
  await expect(page.getByRole('button',{name:'暂停世界时间',exact:true})).toBeEnabled();
  expect((await call('scene_timeline',null,{expectedRevision:3,command:'status'})).paused).toBe(false);
  const wrongRuntime=await client.callTool({name:'scene_query',arguments:{operation:'inspect',expectedRevision:3,expectedRuntimeId:randomUUID()}});
  expect(wrongRuntime.isError).toBe(true);
  expect(JSON.parse(wrongRuntime.content[0].text).code).toBe('PROJECT_RUNTIME_CONFLICT');
  const invalid=await client.callTool({name:'scene_capture',arguments:{operation:'capture',expectedRevision:3,
    view:{position:[1,2,3],target:[1,2,3]}}});
  expect(invalid.isError).toBe(true);
  expect(JSON.parse(invalid.content[0].text).code).toBe('VISUAL_VIEW_INVALID');
  const staleCapture=await client.callTool({name:'scene_capture',arguments:{operation:'capture',expectedRevision:1}});
  expect(staleCapture.isError).toBe(true);
  expect(JSON.parse(staleCapture.content[0].text).code).toBe('PROJECT_REVISION_CONFLICT');
  const first=await client.callTool({name:'scene_observe',arguments:{}});
  const observation=JSON.parse(first.content[0].text);
  expect(observation.project.entities[0].state).toMatchObject({
   motionRate:1,hue:'ff0000',text:'vec3 tint = vec3(1.0);'
  });
  await page.getByRole('button',{name:'lib/motion.js',exact:true}).click();
  await page.getByLabel('文件内容 lib/motion.js').fill(helper.replace('motionRate = 1','motionRate = 2'));
  await page.getByRole('button',{name:'保存源码草稿',exact:true}).click();
  await expect(page.locator('.code-project-editor output').first()).toHaveText('源码草稿已保存');
  const edited=await call('studio_files','file_read',{path:'lib/motion.js'});
  expect(edited.revision).toBe(4);
  expect(edited.content).toContain('motionRate = 2');
  const stale=await client.callTool({name:'studio_files',arguments:{operation:'file',
    action:'patch',path:'lib/motion.js',oldText:'motionRate = 2',newText:'motionRate = 99',
    expectedRevision:1,requestId:randomUUID()}});
  expect(stale.isError).toBe(true);
  expect(JSON.parse(stale.content[0].text).code).toBe('PROJECT_REVISION_CONFLICT');
  await page.getByRole('button',{name:'运行代码世界',exact:true}).click();
  await expect(page.locator('.code-project-editor output').first()).toHaveText('代码世界运行中');
  const reobserved=await client.callTool({name:'scene_observe',arguments:{}});
  expect(JSON.parse(reobserved.content[0].text).project.entities[0].state.motionRate).toBe(2);

  await page.locator('.code-project-file-management > summary').click();
  await page.getByLabel('新增文件路径').fill('notes/readme.txt');
  await page.getByRole('button',{name:'新增文件',exact:true}).click();
  await page.getByLabel('文件内容 notes/readme.txt').fill('project notes');
  await page.getByRole('button',{name:'保存源码草稿',exact:true}).click();
  // Browser actions only schedule an async write. Wait for its persisted revision
  // before starting another batch or the next call can race with PROJECT_BUSY.
  await expect(page.locator('.code-project-editor output').first()).toHaveText('源码草稿已保存');
  const resourceInput=page.locator('.code-project-editor input[type="file"]').last();
  await resourceInput.setInputFiles({name:'note.txt',mimeType:'text/plain',buffer:Buffer.from('embedded bytes')});
  await expect(page.locator('.code-project-editor output').first()).toHaveText('资源文件已导入');
  await expect(page.locator('.code-project-resources')).toContainText('note.txt');
  await page.getByRole('button',{name:'运行代码世界',exact:true}).click();
  await saveWorldAndWait(page);
  const saved=await call('studio_project','save');
  expect(saved.value.files['lib/motion.js']).toContain('motionRate = 2');
  expect(saved.value.files['notes/readme.txt']).toBe('project notes');
  expect(saved.value.resources['note.txt'].mime).toBe('text/plain');

  await page.reload();
  await expect(page.locator('#runtime-status')).toHaveAttribute('data-state','ready',{timeout:60000});
  await page.getByRole('button',{name:'代码世界',exact:true}).click();
  await page.getByLabel('本机代码项目').selectOption({label:'多文件Studio'});
  await page.getByRole('button',{name:'打开代码项目',exact:true}).click();
  await expect(page.getByLabel('项目文件列表')).toContainText('notes/readme.txt');
  await page.getByRole('button',{name:'运行代码世界',exact:true}).click();
  await expect(page.locator('.code-project-actions')).toContainText('"motionRate": 2');
  expect(errors).toEqual([]);
 } finally {await client?.close().catch(()=>{});await server?.close();await rm(root,{recursive:true,force:true});}
});

test('Studio imports the distributable multi-file ShaderMaterial example and restores custom actions',async({page},testInfo)=>{
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto('/studio/?page=world');
 await expect(page.locator('#runtime-status')).toHaveAttribute('data-state','ready',{timeout:60000});
 await page.getByRole('button',{name:'代码世界',exact:true}).click();
 await page.locator('.code-project-editor input[type="file"]').first()
   .setInputFiles(path.resolve('examples/code-project/multifile-studio.json'));
 await expect(page.getByLabel('项目文件列表')).toContainText('shaders/glow.frag');

  await page.getByRole('button',{name:'运行代码世界',exact:true}).click();
 const canvas=page.locator('.studio-code-project-viewport canvas');
 await expect(canvas).toBeVisible();
 const screenshot=await canvas.screenshot({path:testInfo.outputPath('multi-file-glow.png')});
 expect(Math.max(...(await sharp(screenshot).stats()).channels.slice(0,3).map(c=>c.stdev))).toBeGreaterThan(4);
 await page.getByRole('button',{name:'对象属性',exact:true}).click();
 await page.locator('.code-project-action > summary').filter({hasText:'setSpeed'}).click();
 await page.getByLabel('动作参数 speed').fill('2');
 await page.getByRole('button',{name:'执行 setSpeed',exact:true}).click();
 await expect(page.locator('.code-project-action output')).toHaveText('已验证');
 await saveWorldAndWait(page);
 await page.reload();await expect(page.locator('#runtime-status')).toHaveAttribute('data-state','ready',{timeout:60000});
 await page.getByRole('button',{name:'代码世界',exact:true}).click();
 await page.getByLabel('本机代码项目').selectOption({label:'多文件发光雕塑'});
 await page.getByRole('button',{name:'打开代码项目',exact:true}).click();

  await page.getByRole('button',{name:'运行代码世界',exact:true}).click();
 await page.getByRole('button',{name:'对象属性',exact:true}).click();
 await expect(page.locator('.code-project-actions')).toContainText('"speed": 2');
 expect(errors).toEqual([]);
});
