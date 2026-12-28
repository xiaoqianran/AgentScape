// Actual Node host, isolated Chromium private workspaces, and independent authenticated MCP clients.
// Add --life-page after the district display and client mount are integrated.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {chromium} from 'playwright';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
import {withLifeWorkshop} from '../../apps/life/domain/workshop/LifeWorkshop.mjs';
import {residentScreenObservation} from '../../apps/life/domain/workshop/LifeScreenObservation.mjs';
import {openScene} from '../../application/scene/SceneFacade.js';
import {createDistrictProject,residentIds} from '../../apps/life/district.js';
import {ArtifactBrowserFailure} from '../../apps/agent-host/AgentArtifactPreview.mjs';
import {openWorkspaceRenderer} from '../../services/workspace-providers/local-browser.mjs';
import {bindLifeWorkshopPage} from '../../apps/life/domain/workshop/WorkshopPage.mjs';
import {preview} from 'vite';
import {setTimeout as wait} from 'node:timers/promises';
import sharp from 'sharp';
import {fork} from 'node:child_process';
import {existsSync} from 'node:fs';
const argument=name=>{const at=process.argv.indexOf(name);return at<0?undefined:process.argv[at+1];};
const externalUrl=argument('--life-url'),withPage=process.argv.includes('--life-page')||Boolean(externalUrl);
const lifeUrl=externalUrl?new URL(externalUrl):null;
if(lifeUrl&&(lifeUrl.protocol!=='http:'||lifeUrl.hostname!=='127.0.0.1'||!lifeUrl.port||lifeUrl.pathname!=='/apps/life/'||lifeUrl.username||lifeUrl.password||lifeUrl.search||lifeUrl.hash))
  throw Error('Trusted loopback Life URL required');
const evidence=resolve(argument('--evidence-dir')??'.tmp/life-workshop-evidence');
const directory=await mkdtemp(join(tmpdir(),'life-workshop-'));
let browser,workspaceBrowser,workspaceLease,server,web,page,notify,screenBaseline=0,publishedPixels=0,clearedPixels=0,expiredPixels=0;const clients=[],notices=[],children=new Set(),heartbeats=[];
const token=randomBytes(32).toString('hex'),owner='life-owner',worldId='life-district';
let current,residentScene,screenScene;
const client=async(token,path)=>{
  const c=new Client({name:'life-workshop-policy',version:'1'});clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.port+path),{requestInit:{headers:{Authorization:'Bearer '+token}}}));return c;
};
const invoke=(c,name,args={})=>c.callTool({name,arguments:args});
function json(r){assert.ok(!r.isError,JSON.stringify(r.content));return JSON.parse(r.content[0].text);}
const hash=blob=>blob.arrayBuffer().then(b=>createHash('sha256').update(Buffer.from(b)).digest('hex'));
const state=async value=>{
  if(!page)return;
  try{await page.waitForFunction(v=>document.querySelector('#workshop-status')?.dataset.workshopState===v,value,{timeout:60000});}
  catch(error){console.error('Life page:',await page.locator('#status').textContent({timeout:3000}).catch(()=>''),await page.locator('#workshop-status').getAttribute('data-workshop-state',{timeout:3000}).catch(()=>''));throw error;}
  console.error('Life workshop state:',value);
};
let screenshotIndex=0;const canvasFrames=[];let mask=[],privateChanged=0,clearedChanged=0,expiredChanged=0;
async function posterPixels(){
  if(!page)return 0;
  await page.bringToFront();
  await Promise.race([page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))),wait(15000,null,{ref:false}).then(()=>{throw Error('Life render RAF timeout');})]);
  const png=await page.locator('#viewport canvas').first().screenshot({timeout:15000});
  await mkdir(evidence,{recursive:true});await writeFile(join(evidence,'canvas-'+(++screenshotIndex)+'.png'),png);
  const {data,info}=await sharp(png).removeAlpha().raw().toBuffer({resolveWithObject:true});
  canvasFrames.push({data,info});let matches=0;const color=[41,72,101];
  for(let i=0;i<data.length;i+=info.channels)if(color.every((c,k)=>Math.abs(c-data[i+k])<=6))matches++;
  console.error('Poster pixels',matches,info.width,info.height);return matches;
}
// The chrome rendered color is transformed by the world's fog/output settings.
// Gate a substantial blue authored-poster change in the close-up room region,
// then compare precisely the same pixel mask with private/revoked/expired frames.
const maxDiff=(a,b,i)=>Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));
function screenMask(){
  const [before,after]=canvasFrames,{width,height,channels}=before.info;
  assert.equal(after.info.width,width);assert.equal(after.info.height,height);assert.equal(channels,3);
  for(let y=Math.floor(height*.08);y<Math.floor(height*.45);y++)
    for(let x=Math.floor(width*.18);x<Math.floor(width*.73);x++){
      const i=(y*width+x)*3,b=before.data,a=after.data;
      if(a[i+2]>a[i+1]+15&&a[i+1]>a[i]+15&&maxDiff(b,a,i)>=8&&b[i+2]<=b[i+1]+8)mask.push(i);
    }
  assert.ok(mask.length>=1000,'Actual screen did not acquire a substantial rendered blue poster region: '+mask.length);
}
function changed(frame,reference){
  const a=canvasFrames[frame].data,b=canvasFrames[reference].data;
  const count=mask.filter(i=>maxDiff(a,b,i)>=8).length;
  assert.ok(count<=Math.ceil(mask.length*.01),'Display pixels did not match required frame: '+count+'/'+mask.length);
  return count;
}
try{
  // CI uses the installed, pinned Playwright Chromium. PC2 manual run can
  // use its installed Chrome only if the pinned binary is unavailable.
  const browserOptions=process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:
    existsSync(chromium.executablePath())?{}:process.env.CI?{}:{channel:'chrome'};
  browser=await chromium.launch({...browserOptions,headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  // Use the same separate workstation renderer as the actual Life host.
  workspaceLease=await openWorkspaceRenderer(browser,{launchOptions:browserOptions});
  workspaceBrowser=workspaceLease.browser;
  assert.notEqual(workspaceBrowser,browser);
  server=await startServer({port:0,root:join(directory,'mcp'),dataRoot:join(directory,'assets'),
    tokens:[{identity:owner,token}],registerActorExtensions:(s,role)=>current?.registerActor(s,role)});
  const o=await client(token,'/mcp');
  residentScene=await openScene({project:createDistrictProject()});screenScene=residentScene;
  const caption='晨光街区 · 周末画展';
  const pose=(position,quaternion=[0,0,0,1])=>residentScene.setTransform({id:residentIds[1],transform:{position,quaternion}});
  const liveCaption=async(workshop,role,published)=>{
    const proof=await workshop.readScreen(role);
    assert.deepEqual(proof,{displayId:'creation_studio_display',version:published.version,frameHash:published.frameHash,text:caption});
    assert.deepEqual(residentScreenObservation(proof),{kind:'published-screen-text',displayId:'creation_studio_display',text:caption});
  };
  async function createRoles(world=worldId){
    const scope=server.studioBridge.registerAuto(randomUUID(),world,'life-'+randomUUID());
    const timer=setInterval(()=>{try{server.studioBridge.heartbeat(scope.worldSessionId,scope.studioToken);}catch{}},10000);timer.unref();heartbeats.push(timer);
    await invoke(o,'studio_session_status',{worldSessionId:scope.worldSessionId});
    const grant=id=>invoke(o,'studio_actor_grant',{worldSessionId:scope.worldSessionId,actorId:id,ttlSeconds:300}).then(json);
    const a=await grant(residentIds[0]),r=await grant(residentIds[1]);
    const roles=server.actorBindings;
    return {roles,authorRole:roles.authenticate(a.token),reviewerRole:roles.authenticate(r.token),a,r};
  }
  let pair=await createRoles(),published,privateHash,reviewId;
  const adapter={async run({prompt,tools}){
    assert.match(prompt,/gallery.html/);assert.deepEqual(tools.map(t=>t.name),['private_workspace']);
    await tools[0].execute('create',{action:'write',path:'gallery.html',
      content:'<style>body {background-color:#294865;color:white;padding:28px;}</style><main><h1>晨光街区 · 周末画展</h1><p>工作室的公共展览邀请函</p></main>'});
  }};
  await withLifeWorkshop({directory,browser,workspaceBrowser,...pair,screenScene:()=>screenScene,onDisplay:async v=>{notices.push(v);await notify?.(v);}},async workshop=>{
    current=workshop;
    if(withPage){
      if(!lifeUrl)web=await preview({root:resolve('.'),configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:0},logLevel:'error'});
      const origin=lifeUrl?.origin??'http://127.0.0.1:'+web.httpServer.address().port;
      page=await browser.newPage({viewport:{width:1280,height:720}});
      page.on('pageerror',error=>console.error('Life page error:',error.message));
      notify=await bindLifeWorkshopPage(page,{origin,capture:()=>workshop.frame()});
      console.error('Opening production Life page');
      await page.goto(origin+'/apps/life/',{waitUntil:'domcontentloaded',timeout:90000});
      await state('no-signal');
      // Use the actual public OrbitControls, same camera for every screenshot.
      const bounds=await page.locator('#viewport canvas').first().boundingBox();
      assert.ok(bounds,'Life canvas missing');
      const x=bounds.x+bounds.width*.66,y=bounds.y+bounds.height*.40;
      await page.mouse.move(x,y);await page.mouse.down({button:'right'});
      await page.mouse.move(x-bounds.height*.46,y,{steps:12});await page.mouse.up({button:'right'});
      await page.mouse.move(bounds.x+bounds.width*.5,bounds.y+bounds.height*.45);
      await page.mouse.wheel(0,-2600);await page.waitForTimeout(1600);
      await page.mouse.move(bounds.x+bounds.width*.88,y);await page.mouse.down({button:'right'});
      await page.mouse.move(bounds.x+bounds.width*.10,y,{steps:20});await page.mouse.up({button:'right'});await page.waitForTimeout(1600);
      screenBaseline=await posterPixels();console.error('Baseline pixels',screenBaseline);
    }
    for(const [text,html] of [
      ['hidden','<title>hidden</title><p>Public</p>'],
      ['transparent','<p style="color:#0000">transparent</p>'],
      ['clipped','<p style="margin-top:500px">clipped</p>'],
      ['low contrast','<p style="color:#fff;background-color:#fff">low contrast</p>'],
      ['covered','<p style="margin-bottom:0">covered</p><p style="margin-top:-40px;background-color:#fff;padding:30px">Top layer</p>'],
      ['nested cover','<div>nested cover<span style="margin:0 0 0 -100px;background-color:#fff;padding:0 50px">Overlay child</span></div>']
    ]){
      await workshop.author.save(html);
      await assert.rejects(workshop.author.publish({publicText:text}),{code:'ARTIFACT_PUBLIC_TEXT_NOT_VISIBLE'},text);
    }
    assert.match(await workshop.author.create(adapter,'Create an exhibition invitation'),/周末画展/);
    await assert.rejects(workshop.frame(),/FORBIDDEN/);
    published=await workshop.author.publish({publicText:caption});
    await assert.rejects(workshop.readScreen(pair.reviewerRole),{code:'LIFE_WORKSHOP_FORBIDDEN'});
    await assert.rejects(workshop.frame(),/FORBIDDEN/);await state('no-signal');
    const reviewer=await client(pair.r.token,'/actor-mcp');
    const a=await client(pair.a.token,'/actor-mcp');
    assert.ok(!(await reviewer.listTools()).tools.some(t=>t.name==='home_review_offer'||t.name==='private_workspace'));
    assert.ok(!(await a.listTools()).tools.some(t=>t.name==='home_review_reply'));
    // Offering a published version is not a display authorization.
    const pendingId=randomUUID();json(await invoke(a,'home_review_offer',{id:pendingId,version:published.version}));
    json(await invoke(reviewer,'home_review_accept',{id:pendingId}));
    assert.equal((await invoke(reviewer,'home_review_read',{id:pendingId})).isError,true);
    assert.equal((await invoke(reviewer,'home_review_reply',{id:pendingId,verdict:'approve'})).isError,true);
    json(await invoke(a,'home_review_cancel',{id:pendingId}));
    const foreign=await createRoles('other-world');
    await assert.rejects(workshop.author.authorize(published.version,60000,{readers:[foreign.reviewerRole]}),{code:'LIFE_WORKSHOP_FORBIDDEN'});
    await workshop.author.authorize(published.version,60000,{readers:[pair.reviewerRole]});await state('published');
    await assert.rejects(workshop.readScreen(foreign.reviewerRole),{code:'LIFE_WORKSHOP_FORBIDDEN'});
    await assert.rejects(workshop.readScreen(pair.authorRole),{code:'LIFE_WORKSHOP_FORBIDDEN'});
    await assert.rejects(workshop.readScreen({...pair.reviewerRole}),{code:'LIFE_WORKSHOP_FORBIDDEN'});
    await assert.rejects(workshop.readScreen(pair.reviewerRole),{code:'LIFE_SCREEN_NOT_VISIBLE'});
    await pose([14,0,.7]);await liveCaption(workshop,pair.reviewerRole,published);
    await pose([14,0,.7],[0,1,0,0]);
    await assert.rejects(workshop.readScreen(pair.reviewerRole),{code:'LIFE_SCREEN_NOT_VISIBLE'});
    await pose([14,0,.7]);
    await residentScene.addModel({id:'screen_occluder',asset:'builtin://table',position:[14,.8,-.4]});
    await assert.rejects(workshop.readScreen(pair.reviewerRole),{code:'LIFE_SCREEN_NOT_VISIBLE'});
    await residentScene.remove({id:'screen_occluder'});
    await liveCaption(workshop,pair.reviewerRole,published);
    // A late result cannot bind a different managed scene, even with the same role.
    const pendingScene=workshop.readScreen(pair.reviewerRole);screenScene=null;
    await assert.rejects(pendingScene,{code:'LIFE_WORKSHOP_FORBIDDEN'});screenScene=residentScene;
    const cancel=new AbortController(),pendingAbort=workshop.readScreen(pair.reviewerRole,{signal:cancel.signal});cancel.abort();
    await assert.rejects(pendingAbort,{name:'AbortError'});
    if(page){publishedPixels=await posterPixels();screenMask();console.error('Screen mask pixels',mask.length);}
    assert.equal(await hash(await workshop.frame()),published.frameHash);
    await workshop.author.save('<main style="background-color:#a03143"><h1>Private second draft</h1></main>');
    privateHash=createHash('sha256').update(Buffer.from((await workshop.author.preview()).data,'base64')).digest('hex');
    assert.notEqual(privateHash,published.frameHash);assert.equal(await hash(await workshop.frame()),published.frameHash);
    await liveCaption(workshop,pair.reviewerRole,published);
    if(page){await posterPixels();privateChanged=changed(2,1);}
    assert.deepEqual((await workshop.reviewer.ownDraft()).paths,[]);
    reviewId=randomUUID();await workshop.author.offerReview(reviewId,published.version);
    const review=await new Promise((resolve,reject)=>{
      const child=fork(new URL('./home-review-policy.mjs',import.meta.url),[],{stdio:['ignore','ignore','inherit','ipc']});
      children.add(child);let result;
      const timer=setTimeout(()=>{child.kill();reject(Error('LIFE_REVIEW_TIMEOUT'));},30000);
      child.on('message',value=>{result=value;});child.once('error',reject);
      child.once('exit',code=>{clearTimeout(timer);children.delete(child);
        if(code!==0||!result||result.error)reject(Error(result?.error||'REVIEW_FAILED'));else resolve(result);});
      child.send({url:'http://127.0.0.1:'+server.port+'/actor-mcp',token:pair.r.token,policy:'match-palette',color:[41,72,101]});
    });
    assert.notEqual(review.pid,process.pid);assert.equal(review.frameHash,published.frameHash);
    assert.ok(review.matchedFraction>.6);
    const verified=json(await invoke(a,'home_review_verify',{id:reviewId}));assert.equal(verified.verified,true);assert.equal(verified.reply.verdict,'approve');
    const late=workshop.readScreen(pair.reviewerRole);late.catch(()=>{});
    await workshop.author.revoke();await assert.rejects(late,/FORBIDDEN/);
    await assert.rejects(workshop.readScreen(pair.reviewerRole),/FORBIDDEN/);
    await assert.rejects(workshop.frame(),/FORBIDDEN/);await state('no-signal');
    if(page){clearedPixels=await posterPixels();clearedChanged=changed(3,0);}
    assert.deepEqual(notices.slice(0,2),[true,false]);
    await workshop.author.authorize(published.version,60000);
    await assert.rejects(workshop.readScreen(pair.reviewerRole),/FORBIDDEN/);
    await workshop.author.revoke();
    if(page){
      await workshop.author.authorize(published.version,4000,{readers:[pair.reviewerRole]});await state('published');
      await state('no-signal');
      expiredPixels=await posterPixels();expiredChanged=changed(4,0);
      await assert.rejects(workshop.frame(),/FORBIDDEN/);
      await assert.rejects(workshop.readScreen(pair.reviewerRole),/FORBIDDEN/);
      await page.close();page=null;notify=null;
    }
    await invoke(o,'studio_actor_revoke',{grantId:pair.r.grantId});
    assert.throws(()=>workshop.reviewer.inbox(),/FORBIDDEN/);
    current=undefined;
  });
  assert.equal(browser.contexts().length,0);
  assert.equal(workspaceBrowser.contexts().length,0);
  const oldReader=pair.reviewerRole;pair=await createRoles();
  await withLifeWorkshop({directory,browser,workspaceBrowser,...pair,screenScene:()=>screenScene},async workshop=>{
    assert.match(await workshop.author.read(),/Private second draft/);
    await assert.rejects(workshop.frame(),/FORBIDDEN/);
    assert.equal((await workshop.author.verify(reviewId)).verified,true);
    assert.deepEqual(workshop.reviewer.inbox(),[]);
    await assert.rejects(workshop.readScreen(pair.reviewerRole),/FORBIDDEN/);
    await workshop.author.authorize(published.version,60000,{readers:[pair.reviewerRole]});
    assert.equal(await hash(await workshop.frame()),published.frameHash);
    await assert.rejects(workshop.readScreen(oldReader),/FORBIDDEN/);
    await liveCaption(workshop,pair.reviewerRole,published);
    await residentScene.remove({id:residentIds[1]});
    await residentScene.addModel({id:residentIds[1],asset:'builtin://agent',position:[14,0,.7]});
    await assert.rejects(workshop.readScreen(pair.reviewerRole),/FORBIDDEN/);
  });
  assert.equal(browser.contexts().length,0);
  assert.equal(workspaceBrowser.contexts().length,0);
  const chromiumVersion=browser.version(),browserContexts=browser.contexts().length+workspaceBrowser.contexts().length;
  await workspaceLease.close();await browser.close();
  assert.equal(workspaceBrowser.isConnected(),false);assert.equal(browser.isConnected(),false);
  console.log(JSON.stringify({worldId,chromium:chromiumVersion,publishedVersion:published.version,frameHash:published.frameHash,
    privateDraftHashDifferent:privateHash!==published.frameHash,reviewVerified:true,restoredDraft:true,restoredPublicationExplicitGrant:true,
    readerCaption:{sameFrame:true,hiddenDenied:true,farDenied:true,backDenied:true,occludedDenied:true,staleDenied:true,privateDraftDenied:true,defaultDisabled:true},reviewerNoDraft:true,roleScopeDenied:true,lifePage:withPage,screenBaseline,publishedPixels,clearedPixels,expiredPixels,screenMaskPixels:mask.length,privateChanged,clearedChanged,expiredChanged,browserContexts,workspaceRendererIsolated:true,browserProcessesClosed:true}));
}catch(error){
  if(error instanceof ArtifactBrowserFailure)
    console.error('Workspace browser failure:',JSON.stringify(error.diagnostic));
  throw error;
}finally{
  residentScene?.close();
  for(const timer of heartbeats)clearInterval(timer);
  for(const child of children)child.kill();
  for(const c of clients.reverse())await c.close().catch(()=>{});
  try{await workspaceLease?.close();}finally{try{await browser?.close();}finally{await server?.close();await web?.close();await rm(directory,{force:true,recursive:true});}}
}
