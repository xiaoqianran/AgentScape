import {expect,test} from '@playwright/test';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';

test('live MCP sample registration follows observed labels, then independent rubric checks the actual world',async({page,baseURL})=>{
  test.setTimeout(90000);
  const root=await mkdtemp(path.join(tmpdir(),'sample-lab-mcp-')),token=randomBytes(32).toString('hex');
  let app,client;
  try{
    app=await startServer({tokens:[{identity:'sample-lab-test',token}],port:0,root,dataRoot:path.join(root,'assets'),
      studioOrigins:[new URL(baseURL).origin]});
    client=new Client({name:'sample-lab-mcp-regression',version:'1'});
    await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+app.port+'/mcp'),
      {requestInit:{headers:{Authorization:'Bearer '+token}}}));
    const call=async(name,args={})=>{
      const result=await client.callTool({name,arguments:args});
      expect(result.isError,JSON.stringify(result)).not.toBe(true);
      return JSON.parse(result.content[0].text);
    };
    await page.goto('/examples/sample-lab/?seed=2&mcpPort='+app.port);
    await expect(page.locator('#status')).toHaveAttribute('data-state','ready');
    const goal=await page.locator('#goal').textContent();
    expect(goal).toContain('金标样品');expect(goal).toContain('光学登记台');
    const initial=await page.evaluate(()=>window.sampleLab.verify());
    expect(initial.value).toMatchObject({status:'world-incomplete',verifiedCount:3,failedCount:3});
    await page.locator('#mcp').click();
    await expect(page.locator('#mcp-state')).toHaveText('已连接');
    const list=await call('studio_sessions_list'),id=list.worlds.find(w=>w.worldId==='sample-lab')?.worldSessionId;
    expect(id).toBeTruthy();
    const snapshot=await call('scene_observe',{worldSessionId:id});
    const actor=snapshot.actors.selected,sample=snapshot.project.entities.find(e=>e.label==='金标样品'),
      bench=snapshot.project.entities.find(e=>e.label==='光学登记台'),scanner=snapshot.project.entities.find(e=>e.label==='光学登记台确认键');
    const jobs=[];
    const run=async interaction=>{
      const started=await call('scene_interact',{worldSessionId:id,requestId:randomUUID(),interaction:{actor,...interaction}});
      let job;
      await expect.poll(async()=>{job=await call('scene_job',{worldSessionId:id,jobId:started.id});return job.status},{timeout:25000}).not.toBe('running');
      expect(job.status,JSON.stringify(job)).toBe('succeeded');expect(job.result.verification.status).toBe('verified');jobs.push(job);
    };
    await run({action:'invoke',target:sample.id,name:'pickup',source:'native-physics',args:{}});
    await run({action:'invoke',target:bench.id,name:'place',source:'native-physics',args:{surfaceId:'top'}});
    const loaded=await call('scene_observe',{worldSessionId:id,actor,target:scanner.id});
    expect(loaded.state.loadedSpecimen).toBe(sample.id);
    await run({action:'navigate',position:loaded.state.approach});
    await run({action:'invoke',target:scanner.id,name:'register',source:'project',args:{specimenId:sample.id}});
    const final=await page.evaluate(()=>window.sampleLab.proof());
    expect(final.report.value).toMatchObject({status:'world-accepted',verifiedCount:6,failedCount:0});
    const remote=await call('scene_verify',{worldSessionId:id,criteria:final.criteria});
    expect(remote.verification.status).toBe('verified');expect(jobs).toHaveLength(4);
    await page.locator('#mcp').click();
    await expect.poll(async()=>(await call('studio_sessions_list')).worlds.length).toBe(0);
  }finally{await client?.close().catch(()=>{});await app?.close();await rm(root,{recursive:true,force:true});}
});
