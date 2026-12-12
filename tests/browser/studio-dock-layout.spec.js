import { test, expect } from '@playwright/test';

test('dock resizing keeps the viewport aligned and compact tools clear of camera controls',async({page})=>{
  await page.setViewportSize({width:1440,height:940});
  await page.goto('/studio/?page=world&world=woodland-workshop');
  await page.getByRole('group',{name:'世界交互模式'}).getByRole('button',{name:'编辑'}).click();
  await page.locator('.scene-object-row').nth(1).click();
  if (!await page.locator('.panel').isVisible()) await page.locator('[data-dock-view=inspect]').click();
  const canvas=page.locator('#viewport');
  for(const side of ['left','right']){
    const divider=page.locator('.divider-'+side);
    const initial=Number(await divider.getAttribute('aria-valuenow'));
    const before=await canvas.boundingBox();
    await divider.press(side==='left'?'ArrowRight':'ArrowLeft');
    await expect(divider).toHaveAttribute('aria-valuenow',String(initial+12));
    expect((await canvas.boundingBox()).width).toBe(before.width-12);
    await divider.dblclick();
    await expect(divider).toHaveAttribute('aria-valuenow',String(initial));
  }
  await page.locator('.scene-menu > summary').click();
  await expect(page.locator('#authoring-new')).toBeVisible();
  await page.locator('.scene-menu > summary').click();
  for(const width of [1120,960,390]){
    await page.setViewportSize({width,height:900});
    const rail=await page.locator('.utility-rail').boundingBox();
    const view=await canvas.boundingBox();
    expect(rail.x).toBe(view.x);
    expect(rail.width).toBe(view.width);
    expect(rail.y+rail.height).toBeLessThanOrEqual(view.y);
    expect(await page.locator('.utility-rail').evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
  }
});
