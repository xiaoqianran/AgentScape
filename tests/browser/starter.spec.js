import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('first world: real interaction, download, reload and restore', async ({ page }) => {
  // Software WebGL can take several minutes across both scene loads.
  test.slow();
  const errors = [];
  const wasmResponses=new Map();
  page.on('response',response=>{
    const path=new URL(response.url()).pathname;
    if(path.endsWith('.wasm')||path.endsWith('.bin'))wasmResponses.set(path,{status:response.status(),type:response.headers()['content-type']});
  });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/starter/');
  const status = page.getByRole('status');
  await expect(status).toContainText('场景已就绪', { timeout: 60000 });
  await expect(page.locator('html')).toHaveAttribute('lang','zh-CN');
  await expect(page.locator('#move')).toBeDisabled();
  await page.getByRole('button',{name:'移动到指定位置'}).click();
  await expect(status).toContainText('智能体到达指定位置',{timeout:60000});
  // The production browser must execute the split WASM engines, not mocks.
  for(const prefix of ['rapier_wasm3d_bg-gzip-','recast-navigation-gzip-']){
    const actual=[...wasmResponses].find(([path])=>path.includes(prefix));
    expect(actual?.[1].status).toBe(200);
    expect(actual?.[1].type).toContain('application/octet-stream');
  }
  expect([...wasmResponses.keys()].filter(path=>/rapier_wasm3d_bg-.*\.wasm$|recast-navigation\.wasm-.*\.wasm$/.test(path))).toEqual([]);
  await expect(page.locator('#progress')).toHaveText('1 / 3');
  await page.getByRole('button', { name: '拿起杯子' }).click();
  await expect(status).toContainText('已验证，智能体拿起了杯子', { timeout: 60000 });
  await page.getByRole('button', { name: '把杯子放到桌上' }).click();
  await expect(status).toContainText('已验证，杯子已稳稳放在桌上', { timeout: 60000 });
  await expect(page.locator('#progress')).toHaveText('3 / 3');
  await page.locator('#asset').selectOption('chair');
  await page.getByRole('button', { name: '添加物体' }).click();
  await expect(status).toContainText('已添加椅子');
  await page.getByRole('button', { name: '移动最近添加的物体' }).click();
  await expect(status).toContainText('已移动「chair_2」');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载世界' }).click();
  const download = await downloadPromise;
  const savedPath = await download.path();
  const json=await readFile(savedPath,'utf8');
  expect(json).toBe(JSON.stringify(JSON.parse(json)));
  await page.reload();
  await expect(status).toContainText('场景已就绪', { timeout: 60000 });
  await page.locator('#file').setInputFiles(savedPath);
  await expect(status).toContainText('已恢复 5 个物体',{timeout:60000});
  await expect(page.locator('#progress')).toHaveText('0 / 3');
  await expect(page.locator('#count')).toHaveText('5 个物体');
  await page.locator('#file').setInputFiles({name:'large.json',mimeType:'application/json',buffer:Buffer.alloc(256*1024+1,32)});
  await expect(status).toContainText('请在 Studio 中打开较大的项目包');
  await expect(page.locator('#count')).toHaveText('5 个物体');
  await page.screenshot({ path: 'test-results/browser/starter-restored.png' });
  await page.locator('#file').setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{"schema":"unsupported"}') });
  await expect(status).toContainText('无法打开存档');
  await expect(page.locator('#count')).toHaveText('5 个物体');
  page.once('dialog',dialog=>dialog.accept());
  await page.locator('#reset').click();
  await expect(status).toContainText('已恢复初始场景',{timeout:60000});
  await expect(page.locator('#count')).toHaveText('4 个物体');
  await expect(page.locator('#viewport canvas')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('starter canvas follows narrow and wide viewport after runtime startup and after restore', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('/starter/');
  await expect(page.getByRole('status')).toContainText('场景已就绪', { timeout: 60000 });
  await expect(page.getByRole('navigation', { name: '继续探索' }).getByRole('link', { name: /进入 Studio/ })).toHaveAttribute('href', '/studio/');
  await expect(page.getByRole('navigation', { name: '继续探索' }).getByRole('link', { name: /接入 MCP/ })).toBeVisible();

  const checkViewport = async width => {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(async () => page.locator('#viewport canvas').evaluate(canvas => {
      const viewport = document.querySelector('#viewport');
      const ratio = window.devicePixelRatio;
      return {
        resized: canvas.clientWidth === viewport.clientWidth && canvas.clientHeight === viewport.clientHeight,
        nativeWidth: Math.abs(canvas.width - Math.floor(viewport.clientWidth * ratio)) <= 1,
        nativeHeight: Math.abs(canvas.height - Math.floor(viewport.clientHeight * ratio)) <= 1,
        documentWidth: document.documentElement.scrollWidth,
        windowWidth: window.innerWidth,
        webglLost: canvas.getContext('webgl2')?.isContextLost()
      };
    }), { timeout: 15000 }).toEqual({ resized: true, nativeWidth: true, nativeHeight: true, documentWidth: width, windowWidth: width, webglLost: false });
    return await page.locator('#viewport canvas').boundingBox();
  };

  const narrow = await checkViewport(390);
  expect(narrow.width).toBe(390);
  await page.getByRole('button',{name:'放大场景'}).click();
  await expect(page.locator('#viewport')).toHaveCSS('height','844px');
  await page.keyboard.press('Escape');
  await expect(page.locator('#expand')).toHaveAttribute('aria-pressed','false');
  await checkViewport(1024);
  await checkViewport(320);
  await checkViewport(390);

  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载世界' }).click();
  const savedPath = await (await downloadEvent).path();
  await page.locator('#file').setInputFiles(savedPath);
  await expect(page.getByRole('status')).toContainText('已恢复 4 个物体', { timeout: 60000 });
  await checkViewport(390);
  expect(pageErrors).toEqual([]);
});
