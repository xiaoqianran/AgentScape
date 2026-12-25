// node dev/acceptance/home-collaboration.mjs <built external interactive-home desk consumer>
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {chromium} from '@playwright/test';
import {preview} from 'vite';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
import {createAgentComputerHost} from '../../apps/agent-host/AgentComputer.mjs';
import {bindAgentCreativeTool} from '../../apps/agent-host/AgentCreativeTool.mjs';
import {createHomePublication} from '../../apps/agent-host/HomePublication.mjs';
import {openHomeCollaboration} from '../../apps/agent-host/HomeCollaboration.mjs';
import {registerHomeAuthorTools,registerHomeReviewerTools} from '../../apps/agent-host/HomeCollaborationTools.mjs';
import {bindHomeTVs} from '../../examples/interactive-home/tv-viewer.mjs';

if(!process.argv[2])throw Error('Pass built desk consumer');
const directory=await mkdtemp(join(tmpdir(),'home-collaboration-'));
const cleanup=[],children=new Set(),register=new Map();
try{
  const web=await preview({root:resolve(process.argv[2]),configFile:false,preview:{host:'127.0.0.1',port:0}});
  cleanup.push(()=>web.close());
  const origin='http://127.0.0.1:'+web.httpServer.address().port;
  const ownerToken=randomBytes(32).toString('hex');
  const app=await startServer({port:0,root:directory,dataRoot:join(directory,'assets'),tokens:[{identity:'caretaker',token:ownerToken}],
    registerActorExtensions:(server,role)=>register.get(role)?.(server)});
  cleanup.push(()=>app.close());
  const endpoint='http://127.0.0.1:'+app.port;
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});cleanup.push(()=>browser.close());
  const worldId='interactive-home',ownerPrincipal={},visitorPrincipal={},reviewerDisplay={},tvB={};
  const host=createAgentComputerHost(browser,{owners:[{actorId:'helper',principal:ownerPrincipal},{actorId:'visitor',principal:visitorPrincipal}],creative:true});
  cleanup.push(()=>host.close());
  const pub=await createHomePublication(host,{directory,worldId,actorId:'helper',principal:ownerPrincipal,
    displays:[{worldId,displayId:'tv-a',principal:reviewerDisplay},{worldId,displayId:'tv-b',principal:tvB}]});
  cleanup.push(()=>pub.close());
  const page=await browser.newPage();await bindHomeTVs(page,{origin,capture:{'tv-a':()=>pub.frame(reviewerDisplay),'tv-b':()=>pub.frame(tvB)}});
  await page.goto(origin+'/desk.html?cup=kitchen');
  await page.waitForFunction(()=>window.observeHomeTVs||document.querySelector('#note')?.dataset.error,null,{timeout:90000});
  assert.equal(await page.locator('#note').getAttribute('data-error'),null);
  // Trusted test host binds this live desk to a role scope, not to a second world simulator.
  // This exercise only reads the published display and does not dispatch physical actor jobs.
  const {worldSessionId}=app.studioBridge.registerAuto(randomUUID(),worldId,'desk-'+randomUUID());
  page.once('close',()=>app.studioBridge.disconnect(worldSessionId,'STUDIO_DISCONNECTED'));
  const client=new Client({name:'caretaker',version:'1'});cleanup.push(()=>client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(endpoint+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+ownerToken}}}));
  const call=async(name,args)=>{const r=await client.callTool({name,arguments:args});assert.ok(!r.isError,JSON.stringify(r.content));return JSON.parse(r.content[0].text);};
  await call('studio_session_status',{worldSessionId});
  const grant=actorId=>call('studio_actor_grant',{worldSessionId,actorId,ttlSeconds:300});
  const authorGrant=await grant('helper'),reviewGrant=await grant('visitor'),roles=app.actorBindings;
  const authorRole=roles.authenticate(authorGrant.token),reviewerRole=roles.authenticate(reviewGrant.token);
  assert.ok(Object.isFrozen(authorRole));assert.deepEqual(Object.keys(authorRole).sort(),['actorId','owner','worldId','worldSessionId']);
  assert.equal(roles.active({...reviewerRole}),false);
  const pair=await openHomeCollaboration({directory,roles,authorRole,reviewerRole,publication:pub,ownerPrincipal,reviewerDisplay});
  register.set(authorRole,s=>registerHomeAuthorTools(s,pair.author));register.set(reviewerRole,s=>registerHomeReviewerTools(s,pair.reviewer));
  const author=bindAgentCreativeTool(host,{actorId:'helper',principal:ownerPrincipal});await author.execute({action:'open'});
  const path='notice.html',write=content=>author.execute({action:'write',path,content});
  await write('<style>body {background-color:#294865;color:white;}</style><h1>Shared Home</h1>');
  const receipt=await pub.publish(ownerPrincipal,{path});
  await write('<style>body {background-color:#a03143;}</style><h1>Private draft</h1>');
  await author.execute({action:'preview',path});
  const privateHash=createHash('sha256').update(Buffer.from((await author.execute({action:'frame'})).data,'base64')).digest('hex');
  assert.notEqual(privateHash,receipt.frameHash);
  await assert.rejects(host.dispatch(visitorPrincipal,{actorId:'helper',action:'artifact.read',path}),/WORKSPACE_FORBIDDEN/);
  const pre=randomUUID();await pair.author.offer(pre,receipt.version);await pair.reviewer.accept(pre);
  await assert.rejects(pair.reviewer.read(pre),/PUBLICATION_FORBIDDEN/);await pair.author.cancel(pre);
  await pub.grant(ownerPrincipal,{version:receipt.version,displayId:'tv-a',expiresAt:Date.now()+120000});
  await assert.rejects(pub.frame(reviewerDisplay,'0'.repeat(64)),/FORBIDDEN/);
  await page.getByRole('button',{name:'Refresh room TVs'}).click();await page.waitForFunction(()=>!document.querySelector('#room-tvs').disabled);
  const tvs=await page.evaluate(()=>window.observeHomeTVs());
  assert.equal(tvs['tv-a'].state,'published');assert.equal(tvs['tv-b'].state,'no signal');
  function run(config){
    const child=fork(new URL('./home-review-policy.mjs',import.meta.url),[],{stdio:['ignore','ignore','inherit','ipc']});children.add(child);
    return new Promise((res,rej)=>{
      let output;const timer=setTimeout(()=>{child.kill();rej(Error('REVIEW_PROCESS_TIMEOUT'));},40000);
      child.on('message',v=>{output=v;});child.on('error',rej);
      child.on('exit',code=>{clearTimeout(timer);children.delete(child);if(code!==0||!output||output.error)rej(Error(output?.error||'Policy failed'));else res(output);});
      child.send({url:endpoint+'/actor-mcp',...config});
    });
  }
  const runs=[];
  for(const [color,outcome] of [[[41,72,101],'approve'],[[170,10,10],'changes-requested']]){
    const [a,b]=await Promise.all([run({policy:'request-proof',token:authorGrant.token,job:{id:randomUUID(),version:receipt.version}}),
      run({policy:'match-palette',token:reviewGrant.token,color})]);
    assert.notEqual(a.pid,b.pid);assert.equal(a.evidence.reply.verdict,outcome);assert.equal(a.evidence.verified,true);
    assert.equal(b.frameHash,receipt.frameHash);runs.push({author:a.pid,reviewer:b.pid,matchedFraction:b.matchedFraction,verdict:outcome});
  }
  await call('studio_actor_revoke',{grantId:reviewGrant.grantId});
  assert.throws(()=>pair.reviewer.inbox(),/FORBIDDEN/);
  const revoked=await fetch(endpoint+'/actor-mcp',{method:'POST',headers:{Authorization:'Bearer '+reviewGrant.token,'Content-Type':'application/json'},body:'{}'});
  assert.equal(revoked.status,401);
  console.log(JSON.stringify({worldId,chromium:browser.version(),version:receipt.version,approvedPNG:receipt.frameHash,
    privateDraftHashDifferent:true,tvA:tvs['tv-a'].state,tvB:tvs['tv-b'].state,revokedStatus:revoked.status,runs}));
}finally{
  for(const child of children)child.kill();
  try{for(const close of cleanup.reverse())await close();}finally{await rm(directory,{force:true,recursive:true});}
}
