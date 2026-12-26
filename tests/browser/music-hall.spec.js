import {test,expect} from '@playwright/test';

test('music hall bookmark opens the Life piano without manual navigation',async({page})=>{
  await page.goto('/examples/music-hall/');
  await expect(page.locator('#music-tools')).toBeVisible({timeout:90000});
  await expect(page.locator('#music-audio')).toBeEnabled();
  await expect(page.locator('#music-file')).toBeAttached();
});
