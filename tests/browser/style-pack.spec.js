import sharp from 'sharp';
import { test, expect, enterWorld, verifyRenderedWorld, expectSameCanvas, openFiles } from './fixtures.js';
import { readFile } from 'node:fs/promises';
import {unzipSync,strFromU8} from 'three/addons/libs/fflate.module.js';

test('four styles preserve world identity and survive complete project export/import', async ({ page, gateway }, info) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => { if (msg.type()==='error' && /shader|pipeline|GL_INVALID/i.test(msg.text())) errors.push(msg.text()); });
  await enterWorld(page);
  const canvas = await verifyRenderedWorld(page, info);
  const ids = await page.locator('#scene-object-list [data-object-id]').evaluateAll(nodes => nodes.map(node => node.dataset.objectId));
  const timings = [];
  for (const style of ['realistic', 'ink', 'toon', 'low-poly']) {
    const start = Date.now();
    await page.getByLabel('视觉风格', { exact: true }).selectOption(`builtin://${style}`);
    await page.waitForFunction(requested => {
      const control = document.querySelector('.scene-style-control select');
      const status = document.querySelector('.scene-style-control [role="status"]')?.textContent || '';
      return status.includes('失败') || (control?.value === requested && !control.disabled);
    }, `builtin://${style}`, { timeout: 60000 });
    const message = await page.locator('.scene-style-control [role="status"]').textContent();
    let detail = message;
    if (message.includes('失败')) {
      await page.locator('[data-product-nav="agent"]').click();
      await page.locator('details.activity-panel summary').click();
      detail = await page.locator('#log').textContent();
    }
    expect(message, detail).toContain('风格已应用');
    timings.push({ style, milliseconds: Date.now() - start });
    expect(await page.locator('#scene-object-list [data-object-id]').evaluateAll(nodes => nodes.map(node => node.dataset.objectId))).toEqual(ids);
    await expectSameCanvas(page, canvas);
    await verifyRenderedWorld(page, info);
    if (style === 'ink') {
      const png = await page.locator('#viewport canvas').screenshot({path:info.outputPath('ink.png')});
      const pixels = await sharp(png).removeAlpha().raw().toBuffer();
      let chroma = 0;
      for (let i=0; i<pixels.length; i+=3) {
        const r=pixels[i], g=pixels[i+1], b=pixels[i+2];
        chroma += Math.max(r,g,b)-Math.min(r,g,b);
      }
      expect(chroma*3/pixels.length).toBeLessThan(16);
    }
  }
  expect(errors).toEqual([]);
  await openFiles(page);
  const download = page.waitForEvent('download');
  await page.getByRole('button',{name:'导出 .scape（含资源）',exact:true}).click();
  const saved=await download;
  expect(saved.suggestedFilename()).toMatch(/\.scape$/);
  await expect(page.locator('#scene-file-status')).toContainText('已流式导出 .scape');
  const file=await saved.path();
  const bundle=JSON.parse(strFromU8(unzipSync(await readFile(file))['world.json']));
  expect(bundle).toMatchObject({schema:'agentscape.project-bundle',schemaVersion:2,style:{id:'builtin/low-poly'},snapshot:{assets:[]}});
  const styleControl=page.getByLabel('视觉风格',{exact:true});
  await styleControl.selectOption('builtin://toon');
  await expect(styleControl).toBeEnabled();
  await expect(styleControl).toHaveValue('builtin://toon');
  await page.locator('#import-scene-file').setInputFiles(file);
  await expect(page.locator('#scene-file-status')).toContainText('项目已导入', { timeout: 60000 });
  await expect(page.getByLabel('视觉风格', { exact: true })).toHaveValue('builtin://low-poly', { timeout: 60000 });
  expect(await page.locator('#scene-object-list [data-object-id]').evaluateAll(nodes => nodes.map(node => node.dataset.objectId))).toEqual(ids);
  await expectSameCanvas(page, canvas);
  await info.attach('style-switch-timing.json', { body: JSON.stringify({ backend: 'Chromium software rendering', timings }), contentType: 'application/json' });
});
