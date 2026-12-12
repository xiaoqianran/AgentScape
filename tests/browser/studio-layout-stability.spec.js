import { test, expect } from '@playwright/test';

test('Agent tasks keep the camera viewport stable and product routes share one navigation position', async ({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/studio/?page=world&world=');
  await page.getByRole('group',{name:'世界交互模式'}).getByRole('button',{name:'编辑'}).click();
  await page.locator('.scene-object-row').nth(1).click();
  const panel=page.locator('.panel');
  if(await panel.isVisible()) await page.getByLabel('关闭上下文面板').click();
  const canvas=page.locator('#viewport canvas').first();
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  await settle();
  const initial=await canvas.boundingBox();
  await canvas.evaluate(node=>{
    window.canvasChanges=[];
    const observer=new ResizeObserver(()=>window.canvasChanges.push(node.clientWidth));
    observer.observe(node);
  });
  await page.locator('.selection-agent-action').click();
  await expect(panel).toBeVisible();
  await settle();
  expect(await canvas.boundingBox()).toEqual(initial);
  const floating=await panel.boundingBox();
  const setup=page.locator('.world-task-content .task-setup');
  const choices=await setup.boundingBox();
  const scroll=page.locator('.world-task-content .task-scroll');
  await page.locator('.world-task-content .activity-panel summary').click();
  const offset=await scroll.evaluate(node=>{node.scrollTop=node.scrollHeight;return node.scrollTop;});
  expect(await setup.boundingBox()).toEqual(choices);
  await page.locator('#world-inspect-mode').click();
  await settle();
  expect(await panel.boundingBox()).toEqual(floating);
  expect(await canvas.boundingBox()).toEqual(initial);
  await page.locator('#world-task-mode').click();
  await settle();
  expect(await panel.boundingBox()).toEqual(floating);
  expect(await scroll.evaluate(node=>node.scrollTop)).toBe(offset);
  expect(await setup.boundingBox()).toEqual(choices);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await settle();
  expect(await canvas.boundingBox()).toEqual(initial);
  expect(await page.evaluate(()=>[...new Set(window.canvasChanges)])).toEqual([initial.width]);
  await page.locator('[data-dock-view=inspect]').click();
  await settle();
  const docked=await canvas.boundingBox();
  await page.locator('.selection-agent-action').click();
  await expect(page.locator('#world-task-mode')).toHaveAttribute('aria-pressed','true');
  await settle();
  expect(await canvas.boundingBox()).toEqual(docked);
  await page.locator('#world-inspect-mode').click();
  await settle();
  expect(await canvas.boundingBox()).toEqual(docked);

  const positions=()=>page.locator('.brand-home,[data-product-nav],#open-developer').evaluateAll(nodes=>nodes.map(node=>{
    const {x,y,width,height}=node.getBoundingClientRect();
    return [x,y,width,height];
  }));
  for(const width of [1440,1061,821,390]){
    await page.setViewportSize({width,height:900});
    await settle();
    const before=await positions();
    for(const id of ['build','worlds','assets']){
      await page.locator('[data-product-nav="'+id+'"]').click();
      await settle();
      expect(await positions()).toEqual(before);
    }
    await page.locator('[data-product-nav=worlds]').click();
    await page.locator('.worlds-current-action').click();
    await expect(canvas).toBeVisible();
    expect(await positions()).toEqual(before);
  }
});
