import {test,expect} from '@playwright/test';

test('Studio selects an iframe mesh with Alt and applies numeric transforms',async({page})=>{
  await page.goto('/studio/?page=world');
  await page.getByRole('button',{name:'代码世界',exact:true}).click();
  const source=`<!doctype html><body><script type="module">
    import * as THREE from 'three';
    const renderer=new THREE.WebGLRenderer(),scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
    document.body.appendChild(renderer.domElement);
    const box=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial());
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
  await expect.poll(()=>fresh.evaluate(()=>window.box.position.x)).toBe(1);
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
  await expect.poll(inspect).toEqual(['Room','Desk']);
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
  await expect.poll(inspect).toEqual(['Room','Desk']);
  await expect.poll(read).toEqual([1,2,3,false]);
});
