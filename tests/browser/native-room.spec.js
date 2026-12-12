import {test,expect} from '@playwright/test';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import sharp from 'sharp';

test('opens an external Meshopt/KTX2 apartment, scans furnishings, saves a correction and restores it',async({page})=>{
  test.skip(!process.env.AGENTSCAPE_ROOM_GLB,'Run node dev/benchmarks/fetch-native-room.mjs first');
  const file=process.env.AGENTSCAPE_ROOM_GLB;
  const hash=createHash('sha256').update(await readFile(file)).digest('hex');
  expect(hash).toBe('e1e2d25701acf123dc38fb77757d6cf80a552053b4e4d8dd74a05a48254fafd1');
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/studio/?page=world');
  await page.getByRole('button',{name:'代码世界',exact:true}).click({timeout:20000});
  const chooser=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'打开 GLB 场景',exact:true}).click();
  await (await chooser).setFiles(file);
  await expect(page.getByLabel('世界源码')).toHaveValue(/loadEmbeddedGlb/);
  await page.locator('.code-project-run').click();
  const canvas=page.locator('.studio-code-project-viewport canvas');
  await expect(canvas).toBeVisible({timeout:35000});
  await page.getByRole('button',{name:'场景编辑',exact:true}).click();
  const panel=page.locator('.native-semantic-panel');
  await panel.locator('summary').click();
  async function search(query){
    await panel.getByLabel('筛选物品语义').fill(query);
    await panel.getByRole('button',{name:'扫描场景'}).click();
    const row=panel.locator('.native-semantic-results button').filter({has:page.getByText(query,{exact:true})});
    await row.first().click({timeout:5000});
    return row.first();
  }
  for(const [name,category] of Object.entries({bookshelf:'bookshelf',coffee_table:'table',sofa:'sofa',
    floor_lamp:'lamp',blind_left:'blind',plant:'plant',door:'door',rug:'rug',room:'room'})){
    await expect(await search(name)).toContainText(category+' ·');
    await expect(panel).toContainText('世界包围盒尺寸');
  }
  if(process.env.AGENTSCAPE_ROOM_VISION){
    test.setTimeout(240000);
    // Names are used only to select objects and score the model's raw response.
    const expected={bookshelf:['bookcase','bookshelf'],sofa:['studio couch','sofa'],coffee_table:['dining table','table'],
      floor_lamp:['table lamp','lampshade','lamp'],plant:['pot','plant'],rug:['prayer rug','doormat','rug']};
    const results=[];
    for(const [name,labels] of Object.entries(expected)){
      await search(name);
      const next=page.waitForResponse(r=>r.url()==='http://127.0.0.1:4199/recognize'&&r.request().method()==='POST');
      await panel.getByRole('button',{name:'本机四视角识别'}).click();
      const response=await next;
      const frames=response.request().postDataJSON();
      expect(frames).toHaveLength(4);
      for(const frame of frames)expect(frame).toMatch(/^\/9j\/[A-Za-z0-9+/]+=*$/);
      if(process.env.AGENTSCAPE_CACHE_TEST_VIEWS)await writeFile('.tmp/room-views-'+name+'.json',JSON.stringify(frames));
      expect(response.ok()).toBe(true);
      const {model,category,confidence,alternatives,agreement}=await response.json();
      if(process.env.AGENTSCAPE_ROOM_VISION==='clip')expect(model).toContain('clip-');
      await expect(panel).toContainText(model);
      const accepted=category!=='unknown'&&confidence>=.7&&(agreement===undefined||agreement>=3);
      if(agreement!==undefined){
        const result=panel.locator('.native-vision-result');
        await expect(result).toContainText(agreement+' / 4 个视角');
        await expect(result).toContainText(accepted?'已采用视觉类别':'仅供复核');
        const alt=alternatives.find(a=>a.category!=='unknown');
        if(alt){
          await result.getByRole('button',{name:alt.category+' · '+alt.confidence.toFixed(3),exact:true}).click();
          await expect(panel.getByLabel('语义类别')).toHaveValue(alt.category);
          await expect(panel).not.toContainText('来源 review');
        }
      }
      results.push({name,labels,model,category,confidence,alternatives,agreement,coarseMatch:labels.includes(category),accepted});
    }
    await writeFile('.tmp/native-room-vision.json',JSON.stringify({hash,results},null,2)+'\n');
  }
  await search('door');
  await panel.getByLabel('假设质量').fill('1');
  await panel.getByRole('button',{name:'验证关节'}).click();
  await expect(panel.locator('.native-probe-result')).toContainText('临时关节试验');
  await expect(panel.locator('.native-probe-result')).toContainText('通过 0 / 2');
  await expect(panel.locator('.native-probe-result')).toContainText('16 个静态网格');
  await expect(panel.locator('.native-probe-result')).toContainText('最大初始穿透');
  await search('door_mesh');
  await expect(panel).toContainText('所属对象 · door');
  const image=await canvas.screenshot();
  const pixels=await sharp(image).stats();
  expect(Math.max(...pixels.channels.slice(0,3).map(c=>c.stdev))).toBeGreaterThan(8);
  await sharp(image).resize(640).toFile('.tmp/native-room-preview.png');
  await search('sofa');
  await panel.getByLabel('语义名称').fill('客厅沙发');
  await panel.getByRole('button',{name:'修正语义'}).click();
  await expect(panel).toContainText('来源 review');
  await page.getByRole('button',{name:'保存世界状态',exact:true}).click();
  await expect(page.locator('.code-project-editor output').first()).toContainText('世界状态已保存到本机');
  await page.locator('.code-project-run').click();
  await expect(panel).toContainText('已恢复 1 条标注');
  if(!await panel.evaluate(element=>element.open))await panel.locator('summary').click();
  await search('客厅沙发');
  await expect(panel).toContainText('来源 review');
  expect(errors).toEqual([]);
});
