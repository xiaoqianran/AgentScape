import {test,expect} from '@playwright/test';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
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
  await search('sofa');
  await panel.getByRole('button',{name:'采集四视角'}).click();
  await expect(panel.locator('.native-capture-views img')).toHaveCount(4);
  await expect(panel).not.toContainText('来源 review');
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
