import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('restored local district runs one due appointment; stale tabs cannot overwrite it',async({baseURL})=>{
  test.setTimeout(240000);
  const key='agentscape.life.district.v1';
  const profile=await mkdtemp(join(tmpdir(),'life-meeting-profile-'));
  const launch=()=>chromium.launchPersistentContext(profile,{headless:true,baseURL,
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  let context;
  try{
  context=await launch();
  const page=context.pages()[0];let stale=await context.newPage();
  for(const tab of [stale,page]){
    await tab.bringToFront();
    await tab.addInitScript(()=>{const wall=Date.now;Date.now=()=>wall()+(window.testWallOffset??0);});
    await tab.goto('/apps/life/');
    await expect(tab.getByRole('status')).toContainText('欢迎来到晨光街区',{timeout:90000});
  }
  await page.bringToFront();
  await page.locator('#meeting-action').click();
  await expect(page.locator('#meeting-state')).toContainText('已安排');
  const saved=tab=>tab.evaluate(k=>localStorage.getItem(k),key);
  const scheduled=await saved(page);
  expect(scheduled).not.toBeNull();
  // Simulate the BFCache lifecycle notification with time still advancing, a stricter
  // admission check than a frozen tab. No physical job or save may start here.
  await page.evaluate(()=>{
    dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
    window.testWallOffset=86400000;
  });
  await expect(page.locator('#meeting-state')).toContainText('已到期');
  await expect(page.locator('#meeting-action')).toBeDisabled();
  expect(await saved(page)).toBe(scheduled);
  await page.close();
  await stale.bringToFront();
  await stale.locator('#save').click();
  await expect(stale.getByRole('status')).toContainText('其他页面已保存');
  expect(await saved(stale)).toBe(scheduled);
  await context.close();context=await launch();
  stale=context.pages()[0];
  // Offset the clock, never freeze RAF or the initialization deadline of the real scene.
  await stale.addInitScript(()=>{const wall=Date.now;Date.now=()=>wall()+86400000;});
  await stale.goto('/apps/life/');
  await expect(stale.getByRole('status')).toContainText('已恢复街区存档',{timeout:90000});
  await expect(stale.locator('#meeting-state')).toContainText('两位居民已在工作室会面',{timeout:150000});
  const finished=await saved(stale);
  expect(finished).not.toBe(scheduled);
  await stale.reload();
  await expect(stale.locator('#meeting-state')).toContainText('两位居民已在工作室会面',{timeout:90000});
  expect(await saved(stale)).toBe(finished);
  await stale.locator('#resident-tools summary').click();
  for(const [actor,x] of [['a',13.3],['b',14.7]]){
    const p=JSON.parse(await stale.locator('#pose-life_resident_'+actor).getAttribute('data-position'));
    expect(Math.hypot(p[0]-x,p[2]-.7)).toBeLessThan(.35);
  }
  await expect(stale.locator('#wallet')).toHaveText('0');
  // Browsers without Web Locks retain the original manual save path, not multi-writer guarantees.
  await stale.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined}));
  await stale.reload();
  await expect(stale.getByRole('status')).toContainText('已恢复街区存档',{timeout:90000});
  await expect(stale.locator('#meeting-tools')).toBeHidden();
  await stale.locator('#save').click();
  await expect(stale.getByRole('status')).toContainText('已保存当前世界');
  }finally{await context?.close();await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
});
