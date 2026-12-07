import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';

const token='test-browser-world-publish-token-for-isolated-e2e';
test('merges a saved offline edit and a newer shared source without executing or overwriting either',async({page})=>{
  const id='world_merge_'+randomUUID().replaceAll('-','');
  const source='export function createProject(){ throw Error("Do not run this draft"); }';
  const base={schema:'agentscape.code-project',schemaVersion:1,id,name:'Merge test',entry:'main.js',source,
    files:{'extra.js':'export const value=1;'},resources:{}};
  const route='/api/studio/worlds/'+id;
  const publish=async(content,baseVersion)=>{
    const response=await page.request.put(route,{headers:{authorization:'Bearer '+token},data:{kind:'code-project',baseVersion,content}});
    expect(response.status(),await response.text()).toBe(200);
  };
  await publish(base,null);
  await page.goto('/studio/?page=worlds&collection=shared');
  const row=page.locator('[data-shared-world="'+id+'"]');
  await expect(row).toContainText('共享版本 v1',{timeout:30000});
  await row.getByRole('button',{name:'查看源码并选择运行'}).click();
  const editor=page.getByLabel('完整代码项目');
  await expect(editor).toBeVisible({timeout:60000});
  const localSource=source+'\n// Local offline edit';
  await page.getByLabel('世界源码').fill(localSource);
  await page.getByRole('button',{name:'保存源码草稿',exact:true}).click();
  await expect(editor.getByText('源码草稿已保存',{exact:false})).toBeVisible();
  await expect(page.locator('.studio-code-project-viewport canvas')).toHaveCount(0);

  await publish({...base,files:{'extra.js':'export const value=2;'}},1);
  await page.goto('/studio/?page=worlds&collection=shared');
  await expect(row).toContainText('共享版本 v2',{timeout:30000});
  await row.getByRole('button',{name:'历史版本'}).click();
  const merge=page.getByLabel('本机与共享世界三方合并');
  await merge.getByLabel('合并共同基线版本').fill('1');
  await merge.getByRole('button',{name:'预览三方合并'}).click();
  await expect(merge.getByLabel('三方合并结果')).toContainText('无冲突');
  await merge.getByRole('button',{name:'保存合并为独立源码草稿'}).click();
  const link=merge.getByRole('link',{name:'打开合并草稿（仅源码）'});
  await expect(link).toBeVisible();
  const mergedPage=await page.context().newPage();
  try{
    await mergedPage.goto(await link.getAttribute('href'));
    await expect(mergedPage.getByLabel('世界源码')).toHaveValue(localSource,{timeout:60000});
    await expect(mergedPage.getByLabel('代码项目名称')).toHaveValue(/合并草稿/);
    await expect(mergedPage.locator('.studio-code-project-viewport canvas')).toHaveCount(0);
  }finally{await mergedPage.close();}
  const head=await(await page.request.get(route)).json();
  expect(head.version).toBe(2);
  expect(head.content.source).toBe(source);
  expect(head.content.files['extra.js']).toBe('export const value=2;');
  // Both sides editing the same source from the same base must block save.
  await publish({...base,source:source+'\n// Remote competing edit'},2);
  await merge.getByRole('button',{name:'预览三方合并'}).click();
  await expect(merge.getByLabel('三方合并结果')).toContainText('main.js');
  await expect(merge.getByRole('button',{name:'保存合并为独立源码草稿'})).toHaveCount(0);
});
