import {test,expect,enterWorld} from './fixtures.js';

test('Studio discovers a custom framework, dispatches its id, and stays offline when it disappears',async({page,gateway})=>{
  const adapter={id:'sample-agent',label:'Example Framework',available:true};
  const requests=[];
  let registered=true;
  await page.route('http://127.0.0.1:8789/health',route=>route.fulfill({json:{
    status:'ready',adapters:registered?[adapter]:[],backends:{}
  }}));
  await page.route('http://127.0.0.1:8789/run',async route=>{
    requests.push(route.request().postDataJSON());
    await route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({
      type:'run.result',result:{taskStatus:'no-mutation',message:'Observed with sample-agent',execution:[]}
    })+'\n'});
  });
  await enterWorld(page);
  await page.locator('[data-product-nav="agent"]').click();
  const select=page.getByLabel('Agent 引擎');
  await expect(select.locator('option[value="sample-agent"]')).toHaveText(adapter.label);
  await select.selectOption(adapter.id);
  await page.locator('#input').fill('Observe this scene');await page.locator('#send').click();
  await expect.poll(()=>requests.length).toBe(1);
  expect(requests[0]).toMatchObject({backend:adapter.id,prompt:'Observe this scene'});
  expect(Object.keys(requests[0]).sort()).toEqual(['backend','prompt','runId']);
  await expect(select).toBeEnabled();
  registered=false;
  await select.focus();
  await expect(select).toHaveValue(adapter.id);
  await expect(select.locator('option:checked')).toHaveText('sample-agent（已断开）');
  await expect(page.locator('#input')).toBeDisabled();
  expect(gateway.requests).toHaveLength(0);
});
