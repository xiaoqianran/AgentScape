import {expect,test} from '@playwright/test';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';

test('browser live MCP actor view reveals only visible archive landmarks and keeps unconfirmed memory',async({page,baseURL})=>{
  test.setTimeout(90000);
  const root=await mkdtemp(path.join(tmpdir(),'archive-mcp-')),token=randomBytes(32).toString('hex');
  let app,client;
  try{
    app=await startServer({tokens:[{identity:'archive-test',token}],port:0,root,dataRoot:path.join(root,'assets'),studioOrigins:[new URL(baseURL).origin]});
    client=new Client({name:'archive-mcp-regression',version:'1'});
    await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+app.port+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
    const call=async(name,args={})=>{
      const result=await client.callTool({name,arguments:args});expect(result.isError,JSON.stringify(result)).not.toBe(true);return JSON.parse(result.content[0].text);
    };
    await page.goto('/examples/archive-search/?seed=702&mcpPort='+app.port);
    await expect(page.locator('#status')).toHaveAttribute('data-state','ready');
    const goal=await page.locator('#goal').textContent();
    await page.locator('#mcp').click();
    await expect(page.locator('#mcp-state')).toHaveText('已连接');
    const list=await call('studio_sessions_list'),id=list.worlds.find(w=>w.worldId==='archive-search')?.worldSessionId;
    expect(id).toBeTruthy();
    const base={worldSessionId:id,actorIds:['archive-visitor'],view:'actor'};
    const observe=async()=> (await call('scene_perception',base)).observations[0];
    const initial=await observe();
    expect(initial.observations.map(o=>o.label).sort()).toEqual(['东侧通道标记','大厅交接台','西侧通道标记'].sort());
    expect(initial.lastSeen).toEqual([]);expect(initial).not.toHaveProperty('candidateCount');
    expect((await client.callTool({name:'scene_perception',arguments:{...base,includeOccluded:true}})).isError).toBe(true);
    const marker=initial.observations.find(o=>o.label==='西侧通道标记');
    const run=async interaction=>{
      const started=await call('scene_interact',{worldSessionId:id,requestId:randomUUID(),interaction:{actor:'archive-visitor',...interaction}});
      let job;await expect.poll(async()=>{job=await call('scene_job',{worldSessionId:id,jobId:started.id});return job.status},{timeout:25000}).not.toBe('running');
      expect(job.status,JSON.stringify(job)).toBe('succeeded');expect(job.result.verification.status).toBe('verified');
    };
    const nav=position=>run({action:'navigate',position});
    await nav([marker.position[0]-.5,0,marker.position[2]+.4]);
    await nav([marker.position[0]-.5,0,-2.3]);
    await observe();
    await nav([-3.3,0,-2.75]);
    let observed=await observe();
    const chosen=observed.observations.find(o=>goal.includes(o.label)&&o.actionHints.some(h=>h.name==='pickup'));
    expect(chosen).toBeTruthy();
    await run({action:'invoke',target:chosen.id,source:'native-physics',name:'pickup',args:{}});
    observed=await observe();
    const memory=observed.lastSeen.find(o=>o.label==='大厅交接台');
    expect(observed.heldObject).toBe(chosen.id);
    expect(observed.lastSeen.some(item=>item.id===chosen.id)).toBe(false);
    expect(memory.locationStatus).toBe('unconfirmed');expect(memory.ageTicks).toBeGreaterThan(0);
    const [x,,z]=memory.lastSeenPosition;
    await nav([x,0,z+2.1]);await nav([x,0,z+1.25]);
    observed=await observe();
    const table=observed.observations.find(o=>o.label==='大厅交接台');
    expect(table.actionHints).toContainEqual({name:'place',source:'native-physics',surfaceIds:['top']});
    await run({action:'invoke',target:table.id,source:'native-physics',name:'place',args:{surfaceId:'top'}});
    const final=await page.evaluate(()=>window.archiveSearch.proof());
    expect(final.report.value).toMatchObject({status:'world-accepted',verifiedCount:3,failedCount:0});
    await page.locator('#mcp').click();
    await expect.poll(async()=>(await call('studio_sessions_list')).worlds.length).toBe(0);
  }finally{await client?.close().catch(()=>{});await app?.close();await rm(root,{recursive:true,force:true});}
});
