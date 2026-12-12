import {test,expect,waitForRuntimeReady} from './fixtures.js';

const avatarAsset=/\/assets\/player-(?:anime|motion-library)(?:-[A-Za-z0-9_-]+)?\.glb(?:\?|$)/;

async function assertRestoredFirstFrame(page){
  await expect.poll(()=>page.evaluate(()=>window.__agentScapeStartup.some(x=>x.stage==='first-frame'))).toBe(true);
  const stages=await page.evaluate(()=>window.__agentScapeStartup.map(x=>x.stage));
  expect(stages.indexOf('workspace-ready')).toBeGreaterThanOrEqual(0);
  expect(stages.indexOf('first-frame')).toBeGreaterThan(stages.indexOf('workspace-ready'));
}

const routes={build:'.build-workbench',agent:'.agent-welcome',assets:'.resource-console'};
for(const [route,selector] of Object.entries(routes)){
  test('cold '+route+' skips GPU and avatar assets',async({page})=>{
    const requests=[];
    page.on('request',request=>{if(avatarAsset.test(request.url()))requests.push(request.url());});
    await page.addInitScript(()=>{
      window.__gpuRequests=[];
      const getContext=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(type,...args){
        if(['webgl','webgl2','webgpu','experimental-webgl'].includes(type))window.__gpuRequests.push(type);
        return getContext.call(this,type,...args);
      };
      if(navigator.gpu){
        const request=navigator.gpu.requestAdapter.bind(navigator.gpu);
        navigator.gpu.requestAdapter=(...args)=>{window.__gpuRequests.push('adapter');return request(...args);};
      }
    });
    await page.goto('/studio/?page='+route);
    await waitForRuntimeReady(page);
    await expect(page.locator(selector)).toBeVisible();
    await expect.poll(()=>page.evaluate(()=>window.__agentScapeStartup.some(x=>x.stage==='workspace-ready'))).toBe(true);
    expect(requests).toEqual([]);
    expect(await page.evaluate(()=>window.__gpuRequests)).toEqual([]);
    expect(await page.evaluate(()=>window.__agentScapeStartup.some(x=>x.stage==='gpu-activated'))).toBe(false);
    await expect(page.locator('#scene-object-list')).toHaveCount(0);
    if(route!=='agent')return;

    // One representative full navigation exercises the shared activation path.
    const canvas=await page.locator('#viewport canvas').elementHandle();
    const origin=await page.evaluate(()=>performance.timeOrigin);
    await page.getByRole('button',{name:'运行记录',exact:true}).click();
    await expect(page.locator('.runs-console')).toBeVisible();
    for(const next of ['build','assets']){
      await page.locator('[data-product-nav="'+next+'"]').click();
      await expect(page.locator(routes[next])).toBeVisible();
    }
    await page.locator('[data-product-nav="worlds"]').click();
    await expect(page.locator('[data-product-page="worlds"]')).toBeVisible();
    await page.getByRole('button',{name:'进入编辑器',exact:true}).click();
    await expect(page.locator('#scene-object-list')).toBeVisible();
    await expect.poll(()=>page.evaluate(()=>window.__agentScapeStartup.some(x=>x.stage==='gpu-activated'))).toBe(true);
    await assertRestoredFirstFrame(page);
    expect(await canvas.evaluate(el=>el===document.querySelector('#viewport canvas'))).toBe(true);
    expect(await page.evaluate(()=>window.__gpuRequests.length)).toBeGreaterThan(0);
    expect(await page.evaluate(()=>performance.timeOrigin)).toBe(origin);
    expect(await page.evaluate(()=>window.__agentScapeStartup.filter(x=>x.stage==='runtime-ready').length)).toBe(1);
    await expect(page.locator('#viewport canvas')).toHaveCount(1);
    expect(requests).toEqual([]);
  });
}

test('third person requests the real rig once; first person and orbit require neither asset',async({page})=>{
  const requests=[];
  page.on('request',request=>{if(avatarAsset.test(request.url()))requests.push(request.url());});
  await page.goto('/studio/?page=world&world=woodland-workshop&renderer=webgl');
  await waitForRuntimeReady(page);
  await assertRestoredFirstFrame(page);
  const panel=page.locator('.human-views');
  const button=name=>panel.getByRole('button',{name,exact:true});
  await expect(button('第一人称')).toHaveAttribute('aria-pressed','true');
  await expect(panel).toHaveAttribute('data-avatar-state','idle');
  await button('轨道').click();
  expect(requests).toEqual([]);
  await button('第三人称').click();
  await expect(panel).toHaveAttribute('data-avatar-state','ready',{timeout:60000});
  expect(requests).toHaveLength(2);
  const paths=requests.map(url=>new URL(url).pathname).sort();
  expect(paths[0]).toMatch(/player-anime-[A-Za-z0-9_-]+\.glb$/);
  expect(paths[1]).toMatch(/player-motion-library-[A-Za-z0-9_-]+\.glb$/);
  await button('第一人称').click();
  await button('第三人称').click();
  await expect(panel).toHaveAttribute('data-avatar-state','ready');
  expect(requests).toHaveLength(2);
  await expect(page.locator('#viewport canvas')).toHaveCount(1);
});
