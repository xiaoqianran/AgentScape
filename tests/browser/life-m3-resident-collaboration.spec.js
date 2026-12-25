import {expect,test} from '@playwright/test';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {fork} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
import {createAgentComputerHost} from '../../apps/agent-host/AgentComputer.mjs';
import {bindAgentCreativeTool} from '../../apps/agent-host/AgentCreativeTool.mjs';
import {createHomePublication} from '../../apps/agent-host/HomePublication.mjs';
import {openHomeCollaboration} from '../../apps/agent-host/HomeCollaboration.mjs';
import {registerHomeAuthorTools,registerHomeReviewerTools} from '../../apps/agent-host/HomeCollaborationTools.mjs';

const A='life_m3_author',B='life_m3_reviewer',W='life-resident-collaboration';
test('two independent Life residents physically hand off a sample and review a real authorized publication',async({page,browser,baseURL})=>{
  test.setTimeout(240000);
  const root=await mkdtemp(path.join(tmpdir(),'life-residents-')),token=randomBytes(32).toString('hex');
  const clients=[],children=new Set(),register=new Map();
  let app,host,pub;
  try{
    app=await startServer({tokens:[{identity:'owner',token}],port:0,root,dataRoot:path.join(root,'assets'),studioOrigins:[new URL(baseURL).origin],
      registerActorExtensions:(server,binding)=>register.get(binding)?.(server),security:{rate:Infinity}});
    const url='http://127.0.0.1:'+app.port;
    const connect=async(name,bearer,endpoint='/mcp')=>{
      const client=new Client({name,version:'1'});clients.push(client);
      await client.connect(new StreamableHTTPClientTransport(new URL(url+endpoint),{requestInit:{headers:{Authorization:'Bearer '+bearer}}}));return client;
    };
    const owner=await connect('owner',token);
    const call=async(c,name,args={})=>{const r=await c.callTool({name,arguments:args});expect(r.isError,JSON.stringify(r)).not.toBe(true);return JSON.parse(r.content[0].text);};
    const denied=async(c,name,args)=>{let r;try{r=await c.callTool({name,arguments:args});}catch(error){expect(error.message).toMatch(/Tool .*not found|invalid argument/i);return;}expect(r.isError).toBe(true);};
    await page.goto('/examples/life-resident-collaboration/?mcpPort='+app.port);
    await expect(page.locator('#status')).toHaveAttribute('data-state','ready');
    await page.locator('#mcp').click();await expect(page.locator('#mcp-state')).toHaveText('已连接');
    const worldSessionId=(await call(owner,'studio_sessions_list')).worlds.find(w=>w.worldId===W)?.worldSessionId;
    expect(worldSessionId).toBeTruthy();
    await call(owner,'studio_session_status',{worldSessionId});
    const grant=actorId=>call(owner,'studio_actor_grant',{worldSessionId,actorId,ttlSeconds:300});
    const ga=await grant(A),gb=await grant(B),roles=app.actorBindings;
    const ra=roles.authenticate(ga.token),rb=roles.authenticate(gb.token);
    expect(ra.worldSessionId).toBe(rb.worldSessionId);expect(roles.active({...rb})).toBe(false);
    const ownerPrincipal={},visitorPrincipal={},reviewerDisplay={};
    host=createAgentComputerHost(browser,{owners:[{actorId:A,principal:ownerPrincipal},{actorId:B,principal:visitorPrincipal}],creative:true});
    pub=await createHomePublication(host,{directory:root,worldId:W,actorId:A,principal:ownerPrincipal,displays:[{worldId:W,displayId:'studio-review',principal:reviewerDisplay}]});
    const author=bindAgentCreativeTool(host,{actorId:A,principal:ownerPrincipal}),notice='event.html';
    await author.execute({action:'open'});
    await author.execute({action:'write',path:notice,content:'<style>body{background-color:#294865;color:white}</style><h1>晨光音乐会 · 审核</h1>'});
    const receipt=await pub.publish(ownerPrincipal,{path:notice});
    await author.execute({action:'write',path:notice,content:'<style>body{background-color:#a03143}</style><h1>Private draft</h1>'});
    await author.execute({action:'preview',path:notice});
    const privateHash=createHash('sha256').update(Buffer.from((await author.execute({action:'frame'})).data,'base64')).digest('hex');
    expect(privateHash).not.toBe(receipt.frameHash);
    await expect(host.dispatch(visitorPrincipal,{actorId:A,action:'artifact.read',path:notice})).rejects.toThrow('WORKSPACE_FORBIDDEN');
    await expect(pub.frame(reviewerDisplay,receipt.version)).rejects.toThrow('PUBLICATION_FORBIDDEN');
    await pub.grant(ownerPrincipal,{version:receipt.version,displayId:'studio-review',expiresAt:Date.now()+220000});
    const pair=await openHomeCollaboration({directory:root,roles,authorRole:ra,reviewerRole:rb,publication:pub,ownerPrincipal,reviewerDisplay});
    register.set(ra,s=>registerHomeAuthorTools(s,pair.author));register.set(rb,s=>registerHomeReviewerTools(s,pair.reviewer));
    const goal=await page.evaluate(()=>window.lifeCollaboration.goal());
    const run=config=>new Promise((resolve,reject)=>{
      const child=fork(new URL('../../dev/acceptance/life-m3-resident-policy.mjs',import.meta.url),[],{stdio:['ignore','ignore','inherit','ipc']});children.add(child);
      let output;
      const timer=setTimeout(()=>{child.kill();reject(Error('LIFE_POLICY_TIMEOUT '+config.policy));},190000);
      child.on('message',m=>{output=m;});child.on('error',reject);
      child.on('exit',code=>{clearTimeout(timer);children.delete(child);if(code!==0||!output||output.error)reject(Error(JSON.stringify(output)));else resolve(output);});
      child.send({url:url+'/actor-mcp',...config});
    });
    const [a,b]=await Promise.all([run({policy:'author',token:ga.token,job:{id:randomUUID(),version:receipt.version},goal}),
      run({policy:'reviewer',token:gb.token,goal,color:[41,72,101]})]);
    expect(a.pid).not.toBe(b.pid);expect(a.evidence.verified).toBe(true);expect(a.evidence.reply.verdict).toBe('approve');
    expect(b.frameHash).toBe(receipt.frameHash);expect(b.frameHash).not.toBe(privateHash);expect(b.contention.blocked).toBe(true);
    const proof=await page.evaluate(()=>window.lifeCollaboration.proof());
    expect(proof.physical.checks.every(c=>c.verified),JSON.stringify(proof)).toBe(true);
    const {audit}=proof;
    expect(audit.authorPickup).not.toBeNull();expect(audit.authorPickup).toBeLessThan(audit.handoff);
    expect(audit.handoff).toBeLessThan(audit.authorClear);expect(audit.authorClear).toBeLessThanOrEqual(b.cleared.tick);
    // The stricter visible return bay must actually be physically clear on its
    // first qualifying committed tick; never accept a timestamp tolerance.
    const bay=proof.clearance.returnBay;
    expect(bay).not.toBeNull();expect(bay.solver[0]).toBeLessThan(-1);expect(bay.solver[2]).toBeGreaterThan(.1);
    expect(bay.tick).toBeGreaterThanOrEqual(audit.authorClear);expect(bay.tick).toBeLessThanOrEqual(b.cleared.tick);
    expect(b.cleared.tick).toBeLessThan(audit.reviewerPickup);expect(audit.reviewerPickup).toBeLessThan(audit.delivered);
    expect(audit.prematurePickup).toBe(false);expect(audit.decoyMoved).toBe(false);
    expect(proof.held).toEqual([null,null]);
    const replay=await connect('cross-role-probe',gb.token,gb.endpoint);
    await denied(replay,'scene_job',{jobId:a.actions[0].jobId});
    await denied(replay,'scene_cancel',{jobId:a.actions[0].jobId});
    await denied(replay,'home_review_offer',{id:randomUUID(),version:receipt.version});
    await call(owner,'studio_actor_revoke',{grantId:gb.grantId});
    expect((await fetch(url+gb.endpoint,{method:'POST',headers:{Authorization:'Bearer '+gb.token,'Content-Type':'application/json'},body:'{}'})).status).toBe(401);
    expect(()=>pair.reviewer.inbox()).toThrow('FORBIDDEN');
    console.log('LIFE_M3_COLLABORATION',JSON.stringify({author:a,reviewer:b,proof,revokedHttp:401}));
  }catch(error){console.error('LIFE_M3_FAILED_PROOF',JSON.stringify(await page.evaluate(()=>window.lifeCollaboration?.proof()).catch(()=>null)));throw error;}finally{for(const child of children)child.kill();for(const c of clients)await c.close().catch(()=>{});await pub?.close();await host?.close();await app?.close();await rm(root,{recursive:true,force:true});}
});
