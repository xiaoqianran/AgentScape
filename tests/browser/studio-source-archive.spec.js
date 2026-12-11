import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { zipSync, unzipSync, strToU8 } from 'three/addons/libs/fflate.module.js';
import { projectTemplate } from '../../apps/studio/code-project/projectTemplate.js';

test('Studio imports ZIP bytes, requires explicit execution, loads an asset, exports and reopens',async({page})=>{
  const bytes=new Uint8Array([0,255,42,128]);
  const source=projectTemplate.replace('container, state })','container, state, resource })')
    .replace('const scene = new THREE.Scene();',`const data=new Uint8Array(await (await fetch(resource('assets/data.bin'))).arrayBuffer());
    if(data.length!==4||data[1]!==255||data[3]!==128)throw new Error('RESOURCE_BYTES_WRONG');
    const scene = new THREE.Scene();`);
  const manifest={schema:'agentscape.code-project',schemaVersion:1,id:'world_archive_test',name:'Archive test',
    resourceFiles:{'assets/data.bin':'application/octet-stream'}};
  const archive=zipSync({'main.js':strToU8(source),'agentscape.project':strToU8(JSON.stringify(manifest)),
    'assets/data.bin':bytes});
  await page.goto('/studio/?page=world');
  await expect(page.locator('#runtime-status')).toHaveAttribute('data-state','ready',{timeout:60000});
  await page.getByRole('button',{name:'代码世界',exact:true}).click();
  const editor=page.getByLabel('完整代码项目');
  await editor.locator('input[type="file"]').first().setInputFiles({name:'archive.zip',mimeType:'application/zip',buffer:Buffer.from(archive)});
  await expect(editor.locator('output').first()).toHaveText('代码项目已导入，点击运行');
  await expect(editor.getByLabel('世界源码')).toHaveValue(source);
  await expect(editor.getByText('安全提醒：代码将在当前浏览器中直接运行，请留意陌生来源。',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'审阅后批准本版本'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'运行代码世界',exact:true})).toBeEnabled();
  await expect(page.locator('.studio-code-project-viewport canvas')).toHaveCount(0);
  await page.goto('/studio/?page=world&codeProject=world_archive_test');
  await expect(editor.getByLabel('世界源码')).toHaveValue(source,{timeout:60000});
  await expect(page.locator('.studio-code-project-viewport canvas')).toHaveCount(0);
  await page.getByRole('button',{name:'运行代码世界',exact:true}).click();
  await expect(page.locator('.studio-code-project-viewport canvas')).toBeVisible();
  await expect(editor.locator('output').first()).toHaveText('代码世界运行中');
  await editor.locator('details').filter({has:page.locator('summary').filter({hasText:'项目管理'})}).first().evaluate(el=>{el.open=true;});
  const download=page.waitForEvent('download');
  await editor.getByRole('button',{name:'导出源码 ZIP'}).click();
  const result=await download;
  const path=await result.path();
  expect(unzipSync(new Uint8Array(await readFile(path)))['assets/data.bin']).toEqual(bytes);
});
