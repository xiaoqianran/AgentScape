import {buildCodeProject} from '../../apps/shared/node/WorldCompiler.js';
import {test,expect} from '@playwright/test';
import {createHash} from 'node:crypto';
import {mkdtemp,writeFile,rm,readFile,readdir,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';

if(process.env.AGENTSCAPE_VITE_SAMPLES){
  for(const [name,digest] of Object.entries({
    nkthuan:'9c524dbd9470b238b6bf226fdab687d05d970a1edef534f5400e048bbf520a19',
    stnwlls:'50b2f251eaf63222a652015bdca90c8651d640239f72f1940616ef7e331d3289'
  }))test('Vite folder '+name+' mounts its own controls and releases them on rerun',async({page})=>{
    const folder=path.resolve(process.env.AGENTSCAPE_VITE_SAMPLES,name);
    const hash=createHash('sha256');
    for(const file of (await readdir(folder,{recursive:true})).sort()){
      const location=path.join(folder,file);
      if((await stat(location)).isFile())hash.update(file.replaceAll(path.sep,'/')).update(await readFile(location));
    }
    expect(hash.digest('hex')).toBe(digest);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('/studio/?page=world');
    await page.getByRole('button',{name:'代码世界',exact:true}).click({timeout:20000});
    await page.locator('input[webkitdirectory]').first().setInputFiles(folder);
    await expect(page.getByLabel('项目文件列表')).toContainText('agentscape-entry.js');
    const run=page.locator('.code-project-run'),canvas=page.locator('.studio-code-project-viewport canvas');
    await run.click();
    await expect(canvas).toBeVisible({timeout:20000});
    const original=await canvas.elementHandle();
    await expect.poll(()=>original.evaluate(el=>el.clientWidth===el.parentElement.clientWidth&&
      el.clientHeight===el.parentElement.clientHeight)).toBe(true);
    expect(await original.evaluate(el=>el.style.touchAction)).toBe('none');
    if(name==='nkthuan'){
      const first=await canvas.screenshot();
      await expect.poll(async()=>first.equals(await canvas.screenshot())).toBe(false);
    }else await expect(page.locator('.studio-code-project-viewport .lil-gui.root')).toHaveCount(1);
    await run.click();
    await expect.poll(()=>original.evaluate(el=>[el.isConnected,el.style.touchAction])).toEqual([false,'']);
    await expect(canvas).toBeVisible();
    if(name==='stnwlls')await expect(page.locator('.lil-gui.root')).toHaveCount(1);
    expect(errors).toEqual([]);
  });
}

test('imports an ordinary Three.js directory and exposes source hints on its live mesh',async({page})=>{
  const folder=await mkdtemp(path.join(tmpdir(),'native-folder-'));
  try{
    await writeFile(path.join(folder,'main.js'),`
      import * as THREE from 'three';
      const room=new THREE.Scene(),cam=new THREE.PerspectiveCamera(45,1,0.1,100);
      cam.position.z=5;
      const display=new THREE.WebGLRenderer();
      display.setSize(300,300);
      document.body.appendChild(display.domElement);
      const fridgeDoor=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshNormalMaterial());
      room.add(fridgeDoor);
      function openDoor(){fridgeDoor.rotation.y+=0.01;}
      function animate(){requestAnimationFrame(animate);openDoor();display.render(room,cam);}
      animate();
    `);
    await page.goto('/studio/?page=world');
    await page.getByRole('button',{name:'代码世界',exact:true}).click({timeout:15000});
    await page.locator('input[webkitdirectory]').first().setInputFiles(folder);
    await expect(page.getByLabel('项目文件列表')).toContainText('agentscape-entry.js');
    await page.locator('.code-project-run').click();
    await expect(page.locator('.studio-code-project-viewport canvas')).toBeVisible();
    await page.getByRole('button',{name:'场景编辑',exact:true}).click();
    await page.getByText('物品语义与空间关系',{exact:true}).click();
    await page.getByLabel('筛选物品语义').fill('door');
    await page.getByRole('button',{name:'扫描场景'}).click();
    await expect(page.locator('.native-semantic-panel')).toContainText('openDoor');
    await page.getByLabel('假设质量').fill('2');
    await page.getByRole('button',{name:'分析部件'}).click();
    await expect(page.locator('.native-semantic-panel')).toContainText('几何连通块 1');
  }finally{await rm(folder,{recursive:true,force:true});}
});

if(process.env.AGENTSCAPE_THREE_R180){
  test('Three.js r180 official cube HTML, texture and animation loop',async({page})=>{
    const dir=path.resolve(process.env.AGENTSCAPE_THREE_R180);
    for(const [file,hash] of Object.entries({
      'index.html':'3c2b5ad8fafd73eea2bd086f70b9ce1d772327467e4cf6858d001cc9a96f1030',
      'textures/crate.gif':'a890f0a89eadc083cb39bfbe597c1395d7acf47a19f673b5643d4a9c174ea52f'
    }))expect(createHash('sha256').update(await readFile(path.join(dir,file))).digest('hex')).toBe(hash);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('/studio/?page=world');
    await page.getByRole('button',{name:'代码世界',exact:true}).click({timeout:15000});
    await page.locator('input[webkitdirectory]').first().setInputFiles(dir);
    await expect(page.getByLabel('项目文件列表')).toContainText('agentscape-entry.js');
    await page.locator('.code-project-run').click();
    const canvas=page.locator('.studio-code-project-viewport canvas');
    await expect(canvas).toBeVisible();
    await page.getByRole('button',{name:'场景编辑',exact:true}).click();
    await page.getByText('物品语义与空间关系',{exact:true}).click();
    await page.getByLabel('筛选物品语义').fill('mesh');
    await page.getByRole('button',{name:'扫描场景'}).click();
    await expect(page.locator('.native-semantic-panel')).toContainText('animate');
    if(process.env.AGENTSCAPE_TEST_VISION){
      await page.getByRole('button',{name:'本机四视角识别'}).click();
      await expect(page.locator('.native-semantic-panel')).toContainText('mobilenetv2-12-int8');
    }
    const first=await canvas.screenshot();
    await expect.poll(async()=>first.equals(await canvas.screenshot())).toBe(false);
    expect(errors).toEqual([]);
  });
}

if(process.env.AGENTSCAPE_THREE_SURVEY){
  for(const [sample,texture,htmlHash,imageHash,rows] of [
    ['geometry_shapes','uv_grid_opengl.jpg','6fbb1408fe914e941a1bcca5afdc823f4c315b303e3ba3263e3cdd9e94dedbe7','909d9a1eb2a5d5de9d221a5e8de4e9119d409decddf522d48896bd51523d354d',12],
    ['instancing_dynamic','edge3.jpg','834df15b2ac5a3ba02d32ecfdcb2fdc248c919c899f75ec07a4ce9f840e3274f','ca3f16b403df2dfcf9e6e5e1f302b2f8f563d0ce73fa588d9a598d9477cb8b2c',1]
  ])test('Three.js r180 '+sample+' with bundled addons and embedded texture',async({page})=>{
    const dir=path.resolve(process.env.AGENTSCAPE_THREE_SURVEY);
    const html=await readFile(path.join(dir,'webgl_'+sample+'.html'));
    const jpg=await readFile(path.join(dir,texture));
    expect(createHash('sha256').update(html).digest('hex')).toBe(htmlHash);
    expect(createHash('sha256').update(jpg).digest('hex')).toBe(imageHash);
    const work=await mkdtemp(path.resolve('.tmp/shape-entry-'));
    try{
      const entry=path.join(work,'main.js');
      await writeFile(entry,html.toString().split('<script type="module">')[1].split('</script>')[0]);
      const project=await buildCodeProject({entry,id:'native_'+sample,resources:{
        ['textures/'+texture]:{mime:'image/jpeg',base64:jpg.toString('base64')}
      }});
      expect(project.source).toContain('createProject');
      const errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.goto('/studio/?page=world');
      await page.getByRole('button',{name:'代码世界',exact:true}).click({timeout:15000});
      const chooser=page.waitForEvent('filechooser');
      await page.getByRole('button',{name:'导入项目 JSON / ZIP / HTML',exact:true}).click();
      await (await chooser).setFiles({
        name:sample+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))
      });
      await expect(page.locator('.code-project-run')).toBeEnabled();
      await page.locator('.code-project-run').click();
      await expect(page.locator('.studio-code-project-viewport canvas').first()).toBeVisible();
      await page.getByRole('button',{name:'场景编辑',exact:true}).click();
      await page.getByText('物品语义与空间关系',{exact:true}).click();
      await page.getByLabel('筛选物品语义').fill('mesh');
      await page.getByRole('button',{name:'扫描场景'}).click();
      await expect(page.locator('.native-semantic-results button')).toHaveCount(rows);
      if(sample==='instancing_dynamic'){
        await expect(page.locator('.native-semantic-panel')).toContainText('共 10000 个实例');
        const canvas=page.locator('.studio-code-project-viewport canvas').first();
        const first=await canvas.screenshot();
        await expect.poll(async()=>first.equals(await canvas.screenshot()),{timeout:15000}).toBe(false);
      }
      expect(errors).toEqual([]);
    }finally{await rm(work,{recursive:true,force:true});}
  });
}

test('reading desk example distinguishes declared book data and a mug on a desk',async({page})=>{
  await page.goto('/studio/?page=world');
  await page.getByRole('button',{name:'代码世界',exact:true}).click({timeout:20000});
  await page.locator('input[webkitdirectory]').first().setInputFiles(path.resolve('examples/code-project/native-reading-desk'));
  await expect(page.getByLabel('项目文件列表')).toContainText('agentscape-entry.js');
  await page.locator('.code-project-run').click();
  await expect(page.locator('.studio-code-project-viewport canvas')).toBeVisible();
  await page.getByRole('button',{name:'场景编辑',exact:true}).click();
  await page.getByText('物品语义与空间关系',{exact:true}).click();
  const panel=page.locator('.native-semantic-panel');
  await page.getByLabel('筛选物品语义').fill('book');
  await page.getByRole('button',{name:'扫描场景'}).click();
  await expect(panel).toContainText('植物图鉴');
  await expect(panel).toContainText('来源 userData');
  await page.getByLabel('筛选物品语义').fill('mug');
  await page.getByRole('button',{name:'扫描场景'}).click();
  await expect(panel).toContainText('可能由其支撑 · Oak desk');
  await expect(panel).toContainText('pickup');
});
