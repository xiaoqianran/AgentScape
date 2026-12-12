import {test,expect} from '@playwright/test';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
import {projectTemplate} from '../../apps/studio/code-project/projectTemplate.js';

test('Studio native scene search, batch inspection and isolated best-view preview',async({page,baseURL})=>{
  const root=await mkdtemp(path.join(tmpdir(),'studio-native-query-'));
  const token=randomBytes(32).toString('hex');let server,client;
  const pageErrors=[];page.on('pageerror',error=>pageErrors.push(error.message));
  try{
    server=await startServer({tokens:[{identity:'native-query-test',token}],root,port:0,
      dataRoot:path.join(root,'assets'),studioOrigins:[new URL(baseURL).origin]});
    client=new Client({name:'native-query-test',version:'1'});
    await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.port+'/mcp'),{
      requestInit:{headers:{Authorization:'Bearer '+token}}
    }));
    const call=async(name,operation,args={})=>{
      const response=await client.callTool({name,arguments:{...(operation?{operation}:{}),...args}});
      const value=JSON.parse(response.content[0].text);
      expect(response.isError,JSON.stringify(value)).toBeFalsy();
      return value;
    };
    await page.goto('/studio/?page=world&mcpPort='+server.port);
    await expect(page.locator('#runtime-status')).toHaveAttribute('data-state','ready',{timeout:60000});
    await expect.poll(async()=>{
      try{return !(await client.callTool({name:'session_attach',arguments:{}})).isError;}catch{return false;}
    }).toBe(true);
    await call('studio_project','create',{name:'Native scene query',source:projectTemplate});
    await call('studio_project','run',{expectedRevision:1,requestId:randomUUID()});
    const search=await call('scene_query','search',{expectedRevision:1,query:'Mesh',visibleOnly:true});
    const ref=search.items[0];
    expect(ref.objectUuid).toBeTruthy();
    const request={expectedRevision:search.revision,expectedRuntimeId:search.runtimeId,expectedSceneRevision:search.sceneRevision,nodePath:ref.nodePath};
    expect((await call('scene_query','inspect',{...request,objectUuid:ref.objectUuid})).node.objectUuid).toBe(ref.objectUuid);
    const stale=await client.callTool({name:'scene_query',arguments:{operation:'inspect',...request,objectUuid:randomUUID()}});
    expect(stale.isError).toBeTruthy();
    expect(JSON.stringify(stale.content)).toContain('NATIVE_INSPECT_OBJECT_CONFLICT');
    const views=await client.callTool({name:'scene_capture',arguments:{operation:'capture_views',...request,objectUuid:ref.objectUuid,imageMode:'mcp'}});
    expect(views.isError,JSON.stringify(views.content[0])).toBeFalsy();
    expect(views.content).toHaveLength(5);
    expect(views.content.slice(1).every(frame=>frame.type==='image'&&frame.mimeType==='image/jpeg'&&frame.data.startsWith('/9j/'))).toBe(true);
    const staleReview=await client.callTool({name:'scene_query',arguments:{operation:'annotate',...request,objectUuid:randomUUID(),label:'Invalid',category:'invalid'}});
    expect(staleReview.isError).toBeTruthy();
    const annotated=await call('scene_query','annotate',{...request,objectUuid:ref.objectUuid,label:'External review',category:'custom'});
    expect(annotated).toMatchObject({status:'annotated',changed:true,items:[{source:'review',category:'custom'}]});
    await call('scene_query','annotate',{...request,objectUuid:ref.objectUuid,reset:true});
    await page.getByRole('button',{name:'场景编辑',exact:true}).click();
    await page.getByLabel('原生对象搜索').fill('Mesh');
    await page.getByRole('button',{name:'搜索',exact:true}).click();
    await expect(page.locator('.native-world-results button')).toHaveCount(1,{timeout:20000});
    await page.getByRole('button',{name:'批量检查前 8 个'}).click();
    await expect(page.locator('.native-world-inspector')).toContainText('批量检查 1 个对象');
    await page.getByRole('button',{name:'自动找最佳机位'}).click();
    await expect(page.locator('.native-world-preview')).toBeVisible({timeout:30000});
    const src=await page.locator('.native-world-preview').getAttribute('src');
    expect(src).toMatch(/^data:image\/jpeg;base64,/);
    await page.getByText('物品语义与空间关系',{exact:true}).click();
    await page.getByLabel('筛选物品语义').fill('Mesh');
    await page.getByRole('button',{name:'扫描场景'}).click();
    await page.getByLabel('语义名称').fill('雕塑');
    await page.getByLabel('语义类别').fill('sculpture');
    await page.getByRole('button',{name:'修正语义'}).click();
    await expect(page.locator('.native-semantic-panel')).toContainText('来源 review');
    const result=await call('scene_query','semantics',{...request,objectUuid:ref.objectUuid});
    expect(result.items[0]).toMatchObject({label:'雕塑',category:'sculpture',source:'review'});
    await call('studio_project','save',{expectedRevision:1,requestId:randomUUID()});
    await call('studio_project','run',{expectedRevision:1,requestId:randomUUID()});
    const reopened=await call('scene_query','semantics',{expectedRevision:1,query:'雕塑'});
    expect(reopened.items[0]).toMatchObject({source:'review',category:'sculpture',binding:{id:'sculpture'}});
    expect(reopened.items[0].objectUuid).not.toBe(ref.objectUuid);
    const details=page.locator('.native-semantic-panel');
    if(!await details.evaluate(el=>el.hasAttribute('open')))await details.locator('summary').click();
    await page.getByLabel('筛选物品语义').fill('雕塑');
    await page.getByRole('button',{name:'扫描场景'}).click();
    await page.getByRole('button',{name:'撤销修正'}).click();
    await expect(page.locator('.native-semantic-panel')).not.toContainText('来源 review');
    expect(pageErrors).toEqual([]);
  }finally{
    await client?.close().catch(()=>{});
    await server?.close().catch(()=>{});
    await rm(root,{recursive:true,force:true});
  }
});
