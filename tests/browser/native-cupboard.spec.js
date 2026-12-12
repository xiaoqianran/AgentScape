import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

test('opens the handoff ZIP in Studio and checks the restored cupboard before closing it',async({page})=>{
  test.skip(!process.env.AGENTSCAPE_CUPBOARD,'Run node dev/benchmarks/native-handoff.mjs first');
  const zip=await readFile('.tmp/native-cupboard-open.zip');
  const report=JSON.parse(await readFile('.tmp/native-cupboard-report.json','utf8'));
  expect(createHash('sha256').update(zip).digest('hex')).toBe(report.zipSha256);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/studio/?page=world');
  await page.getByRole('button',{name:'代码世界',exact:true}).click({timeout:20000});
  const chooser=page.waitForEvent('filechooser',{timeout:20000});
  await page.getByRole('button',{name:'导入项目 JSON / ZIP / HTML',exact:true}).click();
  await (await chooser).setFiles({
    name:'cupboard.zip',mimeType:'application/zip',buffer:zip
  });
  await expect(page.getByLabel('世界源码')).toHaveValue(/cupboard.glb/);
  await page.locator('.code-project-run').click();
  const canvas=page.locator('.studio-code-project-viewport canvas');
  await expect(canvas).toBeVisible({timeout:45000});
  await page.getByRole('button',{name:'场景编辑',exact:true}).click();
  const panel=page.locator('.native-semantic-panel');
  await panel.locator(':scope > summary').click();
  await expect(panel).toContainText('已恢复 1 条标注');
  await panel.getByLabel('筛选物品语义').fill('展示柜活动门');
  await panel.getByRole('button',{name:'扫描场景'}).click();
  await expect(panel).toContainText('来源 review');
  await panel.locator(':scope > summary').click();
  await page.getByRole('button',{name:'打开世界交互面板'}).click();
  const actions=page.getByLabel('代码世界物理检查器');
  await expect(actions).toBeVisible();
  await actions.getByLabel('交互对象').selectOption('cabinet');
  await actions.locator('#affordance-actor').selectOption('worker');
  await actions.locator('#affordance-choice').selectOption('rotateJoint:panel:native-physics');
  await actions.locator('#affordance-joint').fill('0');
  await expect(actions.getByLabel('物理交互')).not.toContainText('物理状态已验证');
  await canvas.screenshot({path:'.tmp/native-cupboard-open.png'});
  await actions.locator('#execute-affordance').click();
  await expect(actions.getByLabel('物理交互')).toContainText('物理状态已验证',{timeout:45000});
  await canvas.screenshot({path:'.tmp/native-cupboard-closed.png'});
  expect(errors).toEqual([]);
});
