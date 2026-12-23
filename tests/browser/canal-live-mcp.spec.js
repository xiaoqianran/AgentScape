import {expect,test} from '@playwright/test';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';

for(const changed of [false,true])test('live MCP deterministic controller '+(changed?'replans after a physical mid-route change':'takes the near route'),async({page,baseURL},testInfo)=>{
  test.setTimeout(120000);
  const root=await mkdtemp(path.join(tmpdir(),'agentscape-canal-mcp-'));
  const token=randomBytes(32).toString('hex');
  const origin=new URL(baseURL).origin;
  let app,client;
  try{
    app=await startServer({tokens:[{identity:'canal-test',token}],port:0,root,dataRoot:path.join(root,'assets'),studioOrigins:[origin]});
    client=new Client({name:'canal-deterministic-control',version:'1'});
    await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+app.port+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
    let calls=0;
    const call=async(name,args={})=>{
      calls++;
      const response=await client.callTool({name,arguments:args});
      expect(response.isError,JSON.stringify(response)).not.toBe(true);
      return JSON.parse(response.content[0].text);
    };
    expect((await call('studio_sessions_list')).worlds).toEqual([]);
    await page.goto('/examples/canal-station/?mcpPort='+app.port);
    await expect(page.locator('#status')).toHaveAttribute('data-state','ready');
    await expect(page.locator('#mcp-state')).toHaveText('未连接');
    await page.locator('#mcp').click();
    await expect(page.locator('#mcp-state')).toHaveText('已连接');
    const list=await call('studio_sessions_list');
    const worldSessionId=list.worlds.find(w=>w.worldId==='canal-station')?.worldSessionId;
    expect(worldSessionId).toBeTruthy();
    const observe=await call('scene_observe',{worldSessionId});
    const actor=observe.actors.selected,goal=observe.project.entities.find(e=>e.id==='sample-button').state.approach;
    const plan=async()=>await call('scene_navigation',{worldSessionId,actor,position:goal});
    const jobs=[],plans=[];
    const execute=async interaction=>{
      const start=await call('scene_interact',{worldSessionId,requestId:randomUUID(),interaction});
      expect(start.id).toMatch(/^job_/);
      let job;
      await expect.poll(async()=>{
        job=await call('scene_job',{worldSessionId,jobId:start.id});return job.status;
      },{timeout:20000,intervals:[500,750,1000]}).not.toBe('running');
      expect(job.status,JSON.stringify(job)).toBe('succeeded');
      expect(job.result.verification.status).toBe('verified');
      jobs.push({interaction,status:job.status,verification:job.result.verification,value:job.result.value});
    };
    for(let i=0;i<9;i++){
      const diagnosis=await plan(),route=diagnosis.actionRoute;
      expect(route.reachable).toBe(true);
      plans.push({ordinary:diagnosis.current.reachable,route});
      if(i===0){
        expect(diagnosis.current.reachable).toBe(false);
        expect(route.legs.find(l=>l.kind==='action').target).toBe('north-shuttle');
      }
      if(i===1&&changed){
        expect(route.legs.find(l=>l.kind==='action').target).toBe('south-shuttle');
      }
      if(!route.recommendation)break;
      await execute(route.recommendation);
      if(i===0&&changed){
        await page.locator('#maintenance-north').check();
        await expect.poll(async()=>(await call('scene_observe',{worldSessionId,actor,target:'north-shuttle'})).state.blocked).toBe(true);
      }
    }
    const sample=await call('scene_observe',{worldSessionId,actor,target:'sample-button'});
    const capability=sample.capabilities.find(c=>c.available&&c.name==='sample');
    expect(capability).toBeTruthy();
    await execute({action:'invoke',actor,target:'sample-button',name:capability.name,source:capability.source,args:{}});
    const final=await call('scene_observe',{worldSessionId,actor,target:'sample-button'});
    expect(final.state.measured).toBe(true);expect(final.state.travel).toBeCloseTo(.075,3);
    await expect(page.locator('#route')).toContainText('75.00 mm');
    const shuttles=jobs.filter(j=>j.interaction.name==='cross').map(j=>j.interaction.target);
    expect(shuttles).toEqual([changed?'south-shuttle':'north-shuttle','east-shuttle']);
    expect(jobs.length).toBe(changed?7:6);
    await page.locator('#mcp').click();
    await expect.poll(async()=>(await call('studio_sessions_list')).worlds.length).toBe(0);
    await testInfo.attach('control-evidence',{body:JSON.stringify({changed,calls,plans,jobs,final:final.state}),contentType:'application/json'});
    console.log(JSON.stringify({changed,calls,verifiedJobs:jobs.length,shuttles,travel:final.state.travel}));
  }finally{await client?.close().catch(()=>{});await app?.close();await rm(root,{recursive:true,force:true});}
});
