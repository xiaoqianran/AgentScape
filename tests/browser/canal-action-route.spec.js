import {expect,test} from '@playwright/test';
test('canal route UI takes the alternate physical path and verifies the measurement',async({page})=>{
  test.setTimeout(90000);
  await page.goto('/examples/canal-station/?blocked=north-shuttle');
  await expect(page.locator('#status')).toHaveAttribute('data-state','ready');
  const route=await page.evaluate(()=>window.canalStation.read().plan);
  expect(route.legs.filter(l=>l.kind==='action').map(l=>l.target)).toEqual(['south-shuttle','east-shuttle']);
  for(let i=0;i<5;i++){
    await page.locator('#next').click();
    await expect(page.locator('#status')).toHaveAttribute('data-state','ready',{timeout:20000});
    const state=await page.evaluate(()=>window.canalStation.read());
    expect(state.lastJob.result.verification.status).toBe('verified');
  }
  await expect(page.locator('#sample')).toBeEnabled();
  await page.locator('#sample').click();
  await expect(page.locator('#status')).toHaveAttribute('data-state','ready',{timeout:12000});
  const state=await page.evaluate(()=>window.canalStation.read());
  expect(state.sample.measured).toBe(true);
  expect(state.sample.travel).toBeCloseTo(.075,3);
  expect(state.position[2]).toBeGreaterThan(11.7);
});
