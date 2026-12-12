import {test,expect,waitForRuntimeReady} from './fixtures.js';

const avatarAsset=/\/assets\/player-(?:anime|motion-library)(?:-[A-Za-z0-9_-]+)?\.glb(?:\?|$)/;

for (const route of [
  '/studio/?authoring=new&page=world&lesson=first&draftName=First',
  '/studio/?page=build',
  '/studio/?page=agent',
  '/studio/?page=assets'
]) {
  test('does not load third-person assets during startup: '+route,async({page})=>{
    const requests=[];
    page.on('request',request=>{if(avatarAsset.test(request.url()))requests.push(request.url());});
    await page.goto(route,{waitUntil:'domcontentloaded'});
    await waitForRuntimeReady(page);
    if(route.includes('lesson=first'))await expect(page.locator('.first-lesson')).toBeVisible();
    else if(route.includes('page=build'))await expect(page.locator('.build-workbench')).toBeVisible();
    else if(route.includes('page=agent'))await expect(page.locator('.agent-welcome')).toBeVisible();
    else if(route.includes('page=assets'))await expect(page.locator('.resource-console')).toBeVisible();
    await expect.poll(()=>page.evaluate(()=>window.__agentScapeStartup?.some(entry=>entry.stage==='workspace-ready'))).toBe(true);
    expect(requests).toEqual([]);
  });
}

test('third person requests the real rig once; first person and orbit require neither asset',async({page})=>{
  const requests=[];
  page.on('request',request=>{if(avatarAsset.test(request.url()))requests.push(request.url());});
  await page.goto('/studio/?page=world&world=woodland-workshop&renderer=webgl');
  await waitForRuntimeReady(page);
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

test('route views load on navigation without replacing the current runtime',async({page})=>{
  await page.goto('/studio/?page=agent');
  await waitForRuntimeReady(page);
  await expect(page.locator('.agent-welcome')).toBeVisible();
  await expect(page.locator('#scene-object-list')).toHaveCount(0);
  const origin=await page.evaluate(()=>performance.timeOrigin);
  await page.getByRole('button',{name:'运行记录',exact:true}).click();
  await expect(page.locator('.runs-console')).toBeVisible();
  await page.locator('[data-product-nav="build"]').click();
  await expect(page.locator('.build-workbench')).toBeVisible();
  await page.locator('[data-product-nav="assets"]').click();
  await expect(page.locator('.resource-console')).toBeVisible();
  await page.locator('[data-product-nav="worlds"]').click();
  await expect(page.locator('[data-product-page="worlds"]')).toBeVisible();
  expect(await page.evaluate(()=>performance.timeOrigin)).toBe(origin);
  await page.getByRole('button',{name:'进入编辑器',exact:true}).click();
  await expect(page.locator('#scene-object-list')).toBeVisible();
  expect(await page.evaluate(()=>window.__agentScapeStartup.filter(entry=>entry.stage==='runtime-ready').length)).toBe(1);
});

for(const route of ['build','agent','assets']){
  test('non-world '+route+' initializes without a GPU then activates the same canvas',async({page})=>{
    await page.addInitScript(()=>{
      window.__gpuRequests=[];
      const getContext=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(type,...args){
        if(['webgl','webgl2','webgpu','experimental-webgl'].includes(type))window.__gpuRequests.push(type);
        return getContext.call(this,type,...args);
      };
      if(navigator.gpu){
        const request= navigator.gpu.requestAdapter.bind(navigator.gpu);
        navigator.gpu.requestAdapter=(...args)=>{window.__gpuRequests.push('adapter');return request(...args);};
      }
    });
    await page.goto('/studio/?page='+route);
    await waitForRuntimeReady(page);
    await expect.poll(()=>page.evaluate(()=>window.__agentScapeStartup.some(x=>x.stage==='workspace-ready'))).toBe(true);
    expect(await page.evaluate(()=>window.__gpuRequests)).toEqual([]);
    expect(await page.evaluate(()=>window.__agentScapeStartup.some(x=>x.stage==='gpu-activated'))).toBe(false);
    const canvas=await page.locator('#viewport canvas').elementHandle();
    await page.locator('[data-product-nav="worlds"]').click();
    await page.getByRole('button',{name:'进入编辑器',exact:true}).click();
    await expect.poll(()=>page.evaluate(()=>window.__agentScapeStartup.some(x=>x.stage==='gpu-activated'))).toBe(true);
    await expect.poll(()=>page.evaluate(()=>window.__agentScapeStartup.some(x=>x.stage==='first-frame'))).toBe(true);
    expect(await canvas.evaluate(el=>el===document.querySelector('#viewport canvas'))).toBe(true);
    expect(await page.evaluate(()=>window.__gpuRequests.length)).toBeGreaterThan(0);
    await expect(page.locator('#viewport canvas')).toHaveCount(1);
  });
}

test('initial presentation is not submitted before world workspace restore',async({page})=>{
  await page.goto('/studio/?page=world&world=woodland-workshop&renderer=webgl');
  await waitForRuntimeReady(page);
  await expect.poll(()=>page.evaluate(()=>window.__agentScapeStartup.some(x=>x.stage==='first-frame'))).toBe(true);
  const stages=await page.evaluate(()=>window.__agentScapeStartup.map(x=>x.stage));
  expect(stages.indexOf('workspace-ready')).toBeGreaterThanOrEqual(0);
  expect(stages.indexOf('first-frame')).toBeGreaterThan(stages.indexOf('workspace-ready'));
});
