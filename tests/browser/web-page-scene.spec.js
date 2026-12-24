import {test,expect} from '@playwright/test';

test('Studio localizes a selected image and reopens the page offline',async({page})=>{
  let requests=0;
  await page.route('https://assets.example.org/leaf.png',route=>{
    requests++;
    return route.fulfill({contentType:'image/png',headers:{'access-control-allow-origin':'*'},
      body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aWQAAAAASUVORK5CYII=','base64')});
  });
  await page.goto('/studio/?page=world');
  await page.getByRole('button',{name:'代码世界',exact:true}).click();
  const source='<!doctype html><body><img src="https://assets.example.org/leaf.png"></body>';
  await page.locator('.code-project-editor input[type=file]').first().setInputFiles({
    name:'plant.html',mimeType:'text/html',buffer:Buffer.from(source)
  });
  await page.locator('summary').filter({hasText:'工程兼容性'}).click();
  await expect(page.getByRole('button',{name:'下载并预览本地化'})).toBeVisible();
  expect(requests).toBe(0);
  await page.getByRole('button',{name:'下载并预览本地化'}).click();
  await expect(page.getByLabel('批量修改审阅')).toContainText('assets/');
  expect(requests).toBe(1);
  await page.getByRole('button',{name:'应用全部修改'}).click();
  await expect(page.getByLabel('世界源码',{exact:true})).toHaveValue(/\.\/assets\//);
  await page.route('https://assets.example.org/**',route=>route.abort());
  await page.locator('.code-project-run').click();
  const image=page.frameLocator('.studio-code-project-viewport iframe').locator('img');
  await expect(image).toHaveAttribute('src',/^data:image\/png;base64,/);
  await expect.poll(()=>image.evaluate(el=>el.naturalWidth)).toBe(1);
});

test('dynamic objects with explicit IDs survive sibling reordering and restore material edits',async({page})=>{
  await page.goto('/examples/code-project/');
  await page.waitForFunction(()=>window.codeProjectDemo);
  const source=`<!doctype html><body><script type="module">
    import * as T from 'three';
    const scene=new T.Scene(),camera=new T.PerspectiveCamera(),renderer=new T.WebGLRenderer();
    document.body.appendChild(renderer.domElement);
    const shared=new T.MeshStandardMaterial();
    window.items={};
    async function spawn(){
      await Promise.resolve();
      for(const key of ['one','two']){
        const mesh=new T.Mesh(new T.BoxGeometry(),shared);
        mesh.userData.agentScapeId=key;mesh.name='Same';scene.add(mesh);window.items[key]=mesh;
      }
      renderer.render(scene,camera);
    }
    spawn();
  </script></body>`;
  await page.evaluate(async source=>{await window.codeProjectDemo.open({
    schema:'agentscape.code-project',schemaVersion:1,id:'dynamic',name:'dynamic',entry:'index.html',source,resources:{}
  })},source);
  await expect.poll(()=>page.evaluate(()=>window.codeProjectDemo.session.scene.editorView().nativeEditables.total)).toBe(3);
  await page.evaluate(async()=>{
    const {scene}=window.codeProjectDemo.session;
    const id=scene.editorView().nativeEditables.objects[0].id;
    await scene.apply({expectedRevision:scene.getRevision(),operations:[
      {type:'editNative',id,changes:{materialColor:'#00ff00',opacity:0.4,metalness:0.2}}]});
  });
  const canvas=page.frameLocator('iframe[title="dynamic"]').locator('canvas');
  const read=()=>canvas.evaluate(()=>Object.values(window.items).map(o=>[o.material.color.getHexString(),o.material.opacity,o.material.metalness,o.material.transparent]));
  const green=['00ff00',0.4,0.2,true],white=['ffffff',1,0,false];
  await expect.poll(read).toEqual([green,white]);
  await page.evaluate(async()=>{const demo=window.codeProjectDemo;
    const {integrity,...saved}=(await demo.session.save()).value;
    saved.source=saved.source.replace("['one','two']","['two','one']");
    await demo.open(saved);
  });
  await expect.poll(read).toEqual([white,green]);
});

test('Studio selects an iframe mesh with Alt and applies numeric transforms',async({page})=>{
  await page.goto('/studio/?page=world');
  await page.getByRole('button',{name:'代码世界',exact:true}).click();
  const source=`<!doctype html><body><script type="module">
    import * as THREE from 'three';
    const renderer=new THREE.WebGLRenderer(),scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
    document.body.appendChild(renderer.domElement);
    const mat=new THREE.MeshStandardMaterial();
    const box=new THREE.Mesh(new THREE.BoxGeometry(),mat);
    const lamp=new THREE.PointLight();lamp.name='Lamp';scene.add(lamp);
    Object.assign(window,{lamp,camera,mat});
    box.name='Cube';scene.add(box);window.box=box;
    camera.position.z=4;renderer.render(scene,camera);
  </script></body>`;
  await page.locator('.code-project-editor input[type=file]').first().setInputFiles({
    name:'box.html',mimeType:'text/html',buffer:Buffer.from(source)
  });
  await page.locator('.code-project-run').click();
  const canvas=page.frameLocator('.studio-code-project-viewport iframe').locator('canvas');
  await expect(canvas).toBeVisible();
  await page.getByRole('button',{name:'场景编辑',exact:true}).click();
  const visual=page.getByLabel('代码世界可视化编辑');
  const choices=visual.getByLabel('可视化对象列表');
  await expect(choices).toContainText('Cube');
  await canvas.click({modifiers:['Alt']});
  await expect(choices).toHaveValue(/^page_/);
  await visual.getByRole('button',{name:'开启网页三轴'}).click();
  const overlay=page.getByLabel('网页三轴编辑层');
  await expect(overlay).toBeVisible();
  const rect=await overlay.boundingBox();
  const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+32,y,{steps:8});
  await page.mouse.up();
  await expect.poll(()=>canvas.evaluate(()=>window.box.position.x)).toBeGreaterThan(0);
  await visual.getByRole('button',{name:'退出网页三轴'}).click();
  await expect(overlay).toHaveCount(0);
  await visual.getByLabel('position X').fill('1');
  await visual.getByRole('button',{name:'应用变换'}).click();
  await expect.poll(()=>canvas.evaluate(()=>window.box.position.x)).toBe(1);
  await visual.getByLabel('粗糙度').fill('0.23');
  await visual.getByRole('button',{name:'应用外观参数'}).click();
  await expect.poll(()=>canvas.evaluate(()=>[window.box.material.roughness,window.mat.roughness])).toEqual([0.23,1]);
  await choices.selectOption({label:'代码 · Lamp'});
  await visual.getByLabel('灯光强度').fill('5');
  await visual.getByRole('button',{name:'应用外观参数'}).click();
  await expect.poll(()=>canvas.evaluate(()=>window.lamp.intensity)).toBe(5);
  await choices.selectOption({label:'代码 · PerspectiveCamera'});
  await visual.getByLabel('垂直视场角').fill('65');
  await visual.getByRole('button',{name:'应用外观参数'}).click();
  await expect.poll(()=>canvas.evaluate(()=>window.camera.fov)).toBe(65);
  await page.getByRole('button',{name:'源码',exact:true}).click();
  await page.locator('summary').filter({hasText:'工程兼容性'}).click();
  await page.getByRole('button',{name:'预览写回 网页源码'}).click();
  await expect(page.getByLabel('批量修改审阅')).toContainText('box.position.fromArray([1,0,0])');
  await expect(page.getByLabel('世界源码',{exact:true})).toHaveValue(source);
  await page.getByRole('button',{name:'应用全部修改'}).click();
  const editor=page.getByLabel('世界源码',{exact:true});
  await expect(editor).toHaveValue(/box\.position\.fromArray/);
  const edited=await editor.inputValue();
  // The edited HTML must reproduce the transform even without any saved runtime overrides.
  await page.goto('/examples/code-project/');
  await page.waitForFunction(()=>window.codeProjectDemo);
  await page.evaluate(async source=>{await window.codeProjectDemo.open({
    schema:'agentscape.code-project',schemaVersion:1,id:'cleanBox',name:'Clean',entry:'index.html',source,resources:{}
  })},edited);
  const fresh=page.frameLocator('iframe[title="Clean"]').locator('canvas');
  await expect.poll(()=>fresh.evaluate(()=>[window.box.position.x,window.box.material.roughness,
    window.mat.roughness,window.lamp.intensity,window.camera.fov])).toEqual([1,0.23,1,5,65]);
});

test('iframe scene hierarchy, transform edits, undo and persistence',async({page})=>{
  await page.goto('/examples/code-project/');
  await page.waitForFunction(()=>window.codeProjectDemo);
  const source=`<!doctype html><body><script type="module">
    import * as THREE from 'three';
    const renderer=new THREE.WebGLRenderer(),scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
    document.body.appendChild(renderer.domElement);
    const group=new THREE.Group();group.name='Room';scene.add(group);
    const box=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial());
    box.name='Desk';group.add(box);window.box=box;
    camera.position.z=4;renderer.render(scene,camera);
  </script></body>`;
  await page.evaluate(async source=>{await window.codeProjectDemo.open({
    schema:'agentscape.code-project',schemaVersion:1,id:'webScene',name:'Web Scene',entry:'index.html',source,resources:{}
  })},source);
  const frame=page.frameLocator('iframe[title="Web Scene"]');
  await expect(frame.locator('canvas')).toBeVisible();
  const inspect=()=>page.evaluate(()=>window.codeProjectDemo.session.scene.editorView().nativeEditables.objects.map(({label})=>label));
  await expect.poll(inspect).toEqual(['Room','Desk','PerspectiveCamera']);
  const edit=()=>page.evaluate(async()=>{
    const {scene}=window.codeProjectDemo.session;
    const {id}=scene.editorView().nativeEditables.objects.find(item=>item.label==='Desk');
    if(scene.native.editables.getObject(id).parent.name!=='Room')throw Error('PARENT_MISSING');
    const receipt=await scene.apply({expectedRevision:scene.observe().revision,operations:[
      {type:'editNative',id,changes:{position:[1,2,3],visible:false}}]});
    return receipt.status;
  });
  const read=()=>frame.locator('canvas').evaluate(()=>[...window.box.position.toArray(),window.box.visible]);
  expect(await edit()).toBe('succeeded');
  await expect.poll(read).toEqual([1,2,3,false]);
  await page.evaluate(async()=>{await window.codeProjectDemo.session.world.history.undo()});
  await expect.poll(read).toEqual([0,0,0,true]);
  await edit();
  await page.evaluate(async()=>{const demo=window.codeProjectDemo;await demo.open((await demo.session.save()).value)});
  await expect.poll(inspect).toEqual(['Room','Desk','PerspectiveCamera']);
  await expect.poll(read).toEqual([1,2,3,false]);
});

const auditPageHtml=count=>`<!doctype html><body><script type="module">
    import * as THREE from 'three';
    const renderer=new THREE.WebGLRenderer(),scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
    renderer.setSize(64,64);document.body.appendChild(renderer.domElement);
    const geo=new THREE.BoxGeometry(),mat=new THREE.MeshBasicMaterial();
    window.items=[];
    for(let i=0;i<${count};i++){const box=new THREE.Mesh(geo,mat);box.name='Audit'+i;box.userData.agentScapeId='audit'+i;
      scene.add(box);window.items.push(box);}
    camera.position.z=4;renderer.render(scene,camera);
    </script></body>`;

test('web discovery paginates bounded snapshots and can edit meshes after row 256',async({page})=>{
  await page.goto('/studio/?page=world');
  await page.getByRole('button',{name:'代码世界',exact:true}).click();
  await page.locator('.code-project-editor input[type=file]').first().setInputFiles({name:'audit.html',mimeType:'text/html',buffer:Buffer.from(auditPageHtml(300))});
  await page.locator('.code-project-run').click();
  const canvas=page.frameLocator('.studio-code-project-viewport iframe').locator('canvas');
  await expect(canvas).toBeVisible();
  await page.getByRole('button',{name:'场景编辑',exact:true}).click();
  const visual=page.getByLabel('代码世界可视化编辑');
  const choices=visual.getByLabel('可视化对象列表');
  const stats=visual.getByLabel('网页对象发现状态');
  await expect(stats).toContainText('301 / 301');
  await expect(stats).not.toContainText('部分对象');
  await expect(choices.locator('option')).toHaveCount(129);
  await visual.getByRole('button',{name:'下一页',exact:true}).click();
  await expect(choices).toContainText('Audit128');
  await visual.getByLabel('搜索网页对象').fill('Audit299');
  await choices.selectOption({label:'代码 · Audit299'});
  await visual.getByLabel('position X').fill('2');
  await visual.getByRole('button',{name:'应用变换'}).click();
  await expect.poll(()=>canvas.evaluate(()=>window.items[299].position.x)).toBe(2);
  await visual.getByRole('button',{name:'撤销',exact:true}).click();
  await expect.poll(()=>canvas.evaluate(()=>window.items[299].position.x)).toBe(0);
  await visual.getByRole('button',{name:'重做',exact:true}).click();
  await expect.poll(()=>canvas.evaluate(()=>window.items[299].position.x)).toBe(2);
});
test('web discovery reports exact partial count when per-scene management budget is exceeded',async({page})=>{
  await page.goto('/studio/?page=world');
  await page.getByRole('button',{name:'代码世界',exact:true}).click();
  await page.locator('.code-project-editor input[type=file]').first().setInputFiles({name:'larger.html',mimeType:'text/html',buffer:Buffer.from(auditPageHtml(1050))});
  await page.locator('.code-project-run').click();
  await expect(page.frameLocator('.studio-code-project-viewport iframe').locator('canvas')).toBeVisible();
  await page.getByRole('button',{name:'场景编辑',exact:true}).click();
  const stats=page.getByLabel('代码世界可视化编辑').getByLabel('网页对象发现状态');
  await expect(stats).toContainText('1024 / 1051');
  await expect(stats).toContainText('部分对象未发现');
  await expect(stats).toHaveAttribute('role','alert');
});

test('web dynamic deletion discards only the stale history entry and both selectors remain bounded',async({page})=>{
  const html=auditPageHtml(300).replace('renderer.render(scene,camera);','renderer.render(scene,camera);window.removeLast=()=>{scene.remove(window.items[299]);scene.children.reverse();renderer.render(scene,camera)};');
  await page.goto('/studio/?page=world');
  await page.getByRole('button',{name:'代码世界',exact:true}).click();
  await page.locator('.code-project-editor input[type=file]').first().setInputFiles({name:'dynamic.html',mimeType:'text/html',buffer:Buffer.from(html)});
  await page.locator('.code-project-run').click();
  const canvas=page.frameLocator('.studio-code-project-viewport iframe').locator('canvas');
  await expect(canvas).toBeVisible();
  await page.getByRole('button',{name:'场景编辑',exact:true}).click();
  const visual=page.getByLabel('代码世界可视化编辑'),choices=visual.getByLabel('可视化对象列表');
  const interaction=page.getByLabel('交互对象',{exact:true});
  await expect(visual.getByLabel('网页对象发现状态')).toContainText('301 / 301');
  await expect.poll(()=>interaction.locator('option').count()).toBeLessThanOrEqual(130);
  await page.getByLabel('搜索交互对象').fill('Audit298');
  await interaction.selectOption({label:'Audit298 · 可编辑对象'});
  await visual.getByLabel('position X').fill('5');
  await visual.getByRole('button',{name:'应用变换'}).click();
  await expect.poll(()=>canvas.evaluate(()=>window.items[298].position.x)).toBe(5);
  await visual.getByLabel('搜索网页对象').fill('Audit299');
  await choices.selectOption({label:'代码 · Audit299'});
  await visual.getByLabel('position X').fill('7');
  await visual.getByRole('button',{name:'应用变换'}).click();
  await expect.poll(()=>canvas.evaluate(()=>window.items[299].position.x)).toBe(7);
  await page.waitForTimeout(1300);
  await canvas.evaluate(()=>window.removeLast());
  await expect(visual.getByLabel('网页对象发现状态')).toContainText('300 / 300');
  const undo=visual.getByRole('button',{name:'撤销',exact:true});
  await undo.click();
  await expect(visual.getByRole('status')).toContainText('已跳过失效对象的历史记录');
  expect(await canvas.evaluate(()=>[window.items[298].position.x,window.items[299].position.x])).toEqual([5,7]);
  await expect(undo).toBeEnabled();
  await undo.click();await expect.poll(()=>canvas.evaluate(()=>window.items[298].position.x)).toBe(0);
  await expect(undo).toBeDisabled();
});
