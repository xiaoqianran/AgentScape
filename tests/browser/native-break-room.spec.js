import {test,expect} from '@playwright/test';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const cases=[
  [1,'chairs','chair'],[3,'freezer_door','door'],[5,'fridge_door','door'],
  [6,'lights','lamp'],[9,'microwave_door','door'],[12,'wall','wall']
];

test('classifies anonymized break room objects with the frozen indoor vocabulary',async({page})=>{
  test.skip(!process.env.AGENTSCAPE_BREAK_ROOM,'Requires the CC0 break room and local CLIP service');
  test.setTimeout(240000);
  const bytes=await readFile(process.env.AGENTSCAPE_BREAK_ROOM);
  const assetSha256=digest(bytes);
  expect(assetSha256).toBe('6f9e7657565ff0a92c75e6ec8ef484e7377f4a536314af6f868efa9c0edceb2e');
  const backendSha256=digest((await readFile('dev/semantic_clip.py','utf8')).replaceAll('\r\n','\n'));
  expect(backendSha256).toBe('a575ade972605e5e195f16d77e1887c2ffd2171714866110c63bc86f2dd4a39f');
  const end=20+bytes.readUInt32LE(12);
  const data=JSON.parse(bytes.toString('utf8',20,end));
  for(const [index,name] of cases)expect(data.nodes[index].name).toBe(name);
  for(const list of [data.meshes,data.materials,data.nodes]){
    list.forEach((entry,index)=>{delete entry.extras;entry.name='X'+index;});
  }
  const json=Buffer.from(JSON.stringify(data));
  const padded=Buffer.alloc(Math.ceil(json.length/4)*4,32);
  json.copy(padded);
  const buffer=Buffer.concat([bytes.subarray(0,20),padded,bytes.subarray(end)]);
  buffer.writeUInt32LE(buffer.length,8);
  buffer.writeUInt32LE(padded.length,12);
  await page.goto('/studio/?page=world');
  await page.getByRole('button',{name:'代码世界',exact:true}).click({timeout:20000});
  const chooser=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'打开 GLB 场景',exact:true}).click();
  await (await chooser).setFiles({name:'scene.glb',mimeType:'model/gltf-binary',buffer});
  await expect(page.getByLabel('世界源码')).toHaveValue(/loadEmbeddedGlb/);
  await page.locator('.code-project-run').click();
  await expect(page.locator('.studio-code-project-viewport canvas')).toBeVisible({timeout:45000});
  await page.getByRole('button',{name:'场景编辑',exact:true}).click();
  const panel=page.locator('.native-semantic-panel');
  await panel.locator('summary').click();
  const results=[];
  for(const [index,original,expected] of cases){
    const name='X'+index;
    await panel.getByLabel('筛选物品语义').fill(name);
    await panel.getByRole('button',{name:'扫描场景'}).click();
    await panel.locator('.native-semantic-results').getByText(name,{exact:true}).click();
    await expect(panel).toContainText('来源 unknown');
    const hint=panel.locator('.native-geometry-hint');
    await expect(hint).toHaveCount(expected==='door'?1:0);
    if(expected==='door'){
      await hint.getByRole('button').click();
      await expect(panel.getByLabel('语义类别')).toHaveValue('door');
      await expect(panel).toContainText('来源 unknown');
      await expect(panel.getByRole('button',{name:'验证关节'})).toHaveCount(0);
    }
    const next=page.waitForResponse(r=>r.url()==='http://127.0.0.1:4199/recognize'&&r.request().method()==='POST');
    await panel.getByRole('button',{name:'本机四视角识别'}).click();
    const response=await next,frames=response.request().postDataJSON();
    expect(frames).toHaveLength(4);
    for(const frame of frames)expect(frame).toMatch(/^\/9j\/[A-Za-z0-9+/]+=*$/);
    const {model,category,confidence,agreement,alternatives}=await response.json();
    expect(model).toBe('clip-vit-b32-int8-indoor-v1');
    await expect(panel).toContainText(model);
    const accepted=confidence>=.7&&agreement>=3&&category!=='unknown';
    await expect(panel).toContainText(accepted?'来源 vision':'来源 unknown');
    results.push({original,name,expected,category,confidence,agreement,alternatives,accepted,
      match:category===expected,viewsSha256:digest(JSON.stringify(frames))});
  }
  await writeFile('.tmp/native-break-results.json',JSON.stringify({assetSha256,backendSha256,results},null,2)+'\n');
});
