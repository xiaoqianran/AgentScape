import {test,expect} from '@playwright/test';

test('published code world covers are static and available in both catalogues',async({page})=>{
  for(const url of ['/examples/','/studio/?page=worlds']){
    await page.goto(url);
    if(url.includes('studio'))await page.locator('[aria-label="世界分类"] button').filter({hasText:'代码世界'}).click();
    const card=page.locator('[data-code-world="astra-manhattan"]');
    await expect(card).toBeVisible();
    const image=card.locator('img');
    await expect(image).toBeVisible();
    await expect.poll(()=>image.evaluate(img=>img.complete&&img.naturalWidth===960&&img.naturalHeight===540)).toBe(true);
    await expect(card.locator('canvas')).toHaveCount(0);
    await expect(card.getByRole('link',{name:'独立体验'})).toHaveAttribute('href','/examples/astra-manhattan/');
  }
});
