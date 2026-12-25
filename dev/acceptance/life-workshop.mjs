// Actual Node host, isolated Chromium private workspaces, and independent authenticated MCP clients.
// Add --life-page after the district display and client mount are integrated.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
import {withLifeWorkshop} from '../../apps/life/domain/workshop/LifeWorkshop.mjs';
import {bindLifeWorkshopPage} from '../../apps/life/domain/workshop/WorkshopPage.mjs';
import {createServer} from 'vite';
import sharp from 'sharp';
import {fork} from 'node:child_process';
const directory=await mkdtemp(join(tmpdir(),'life-workshop-'));
let browser,server,web,page,notify,screenBaseline=0,publishedPixels=0,clearedPixels=0,expiredPixels=0;const clients=[],notices=[],children=new Set(),heartbeats=[];
const token=randomBytes(32).toString('hex'),owner='life-owner',worldId='life-district';
let current;
const client=async(token,path)=>{
  const c=new Client({name:'life-workshop-policy',version:'1'});clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.port+path),{requestInit:{headers:{Authorization:'Bearer '+token}}}));return c;
};
const invoke=(c,name,args={})=>c.callTool({name,arguments:args});
function json(r){assert.ok(!r.isError,JSON.stringify(r.content));return JSON.parse(r.content[0].text);}
const hash=blob=>blob.arrayBuffer().then(b=>createHash('sha256').update(Buffer.from(b)).digest('hex'));
const state=async value=>{
  if(page)await page.waitForFunction(v=>document.querySelector('#workshop-status')?.dataset.workshopState===v,value,{timeout:30000});
};
async function posterPixels(){
  if(!page)return 0;
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const png=await page.locator('#viewport canvas').first().screenshot();
  const {data,info}=await sharp(png).removeAlpha().raw().toBuffer({resolveWithObject:true});
  let matches=0;const color=[41,72,101];
  for(let i=0;i<data.length;i+=info.channels)if(color.every((c,k)=>Math.abs(c-data[i+k])<=6))matches++;
  return matches;
}
try{
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  server=await startServer({port:0,root:join(directory,'mcp'),dataRoot:join(directory,'assets'),
    tokens:[{identity:owner,token}],registerActorExtensions:(s,role)=>current?.registerActor(s,role)});
  const o=await client(token,'/mcp');
  async function createRoles(){
    const scope=server.studioBridge.registerAuto(randomUUID(),worldId,'life-'+randomUUID());
    const timer=setInterval(()=>{try{server.studioBridge.heartbeat(scope.worldSessionId,scope.studioToken);}catch{}},10000);timer.unref();heartbeats.push(timer);
    await invoke(o,'studio_session_status',{worldSessionId:scope.worldSessionId});
    const grant=id=>invoke(o,'studio_actor_grant',{worldSessionId:scope.worldSessionId,actorId:id,ttlSeconds:300}).then(json);
    const a=await grant('creation_artist'),r=await grant('creation_critic');
    const roles=server.actorBindings;
    return {roles,authorRole:roles.authenticate(a.token),reviewerRole:roles.authenticate(r.token),a,r};
  }
  let pair=await createRoles(),published,privateHash,reviewId;
  const adapter={async run({prompt,tools}){
    assert.match(prompt,/gallery.html/);assert.deepEqual(tools.map(t=>t.name),['private_workspace']);
    await tools[0].execute('create',{action:'write',path:'gallery.html',
      content:'<style>body {background-color:#294865;color:white;padding:28px;}</style><main><h1>晨光街区 · 周末画展</h1><p>工作室的公共展览邀请函</p></main>'});
  }};
  await withLifeWorkshop({directory,browser,...pair,onDisplay:async v=>{notices.push(v);await notify?.(v);}},async workshop=>{
    current=workshop;
    if(process.argv.includes('--life-page')){
      web=await createServer({cacheDir:join(directory,'vite'),server:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error'});
      await web.listen();const origin='http://127.0.0.1:'+web.httpServer.address().port;
      page=await browser.newPage();
      notify=await bindLifeWorkshopPage(page,{origin,capture:()=>workshop.frame()});
      await page.goto(origin+'/apps/life/');await state('no-signal');screenBaseline=await posterPixels();
    }
    assert.match(await workshop.author.create(adapter,'Create an exhibition invitation'),/周末画展/);
    await assert.rejects(workshop.frame(),/FORBIDDEN/);
    published=await workshop.author.publish();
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
    await workshop.author.authorize(published.version,60000);await state('published');
    if(page){publishedPixels=await posterPixels();assert.ok(publishedPixels>=screenBaseline+8,'No published poster pixels on the actual Life canvas');}
    assert.equal(await hash(await workshop.frame()),published.frameHash);
    await workshop.author.save('<main style="background-color:#a03143"><h1>Private second draft</h1></main>');
    privateHash=createHash('sha256').update(Buffer.from((await workshop.author.preview()).data,'base64')).digest('hex');
    assert.notEqual(privateHash,published.frameHash);assert.equal(await hash(await workshop.frame()),published.frameHash);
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
    await workshop.author.revoke();await assert.rejects(workshop.frame(),/FORBIDDEN/);await state('no-signal');
    if(page){clearedPixels=await posterPixels();assert.ok(clearedPixels<screenBaseline+8,'Revoked pixels still visible');}
    assert.deepEqual(notices.slice(0,2),[true,false]);
    if(page){
      await workshop.author.authorize(published.version,4000);await state('published');await state('no-signal');
      expiredPixels=await posterPixels();assert.ok(expiredPixels<screenBaseline+8,'Expired pixels still visible');
      await assert.rejects(workshop.frame(),/FORBIDDEN/);
      await page.close();page=null;notify=null;
    }
    await invoke(o,'studio_actor_revoke',{grantId:pair.r.grantId});
    assert.throws(()=>workshop.reviewer.inbox(),/FORBIDDEN/);
    current=undefined;
  });
  assert.equal(browser.contexts().length,0);
  pair=await createRoles();
  await withLifeWorkshop({directory,browser,...pair},async workshop=>{
    assert.match(await workshop.author.read(),/Private second draft/);
    await assert.rejects(workshop.frame(),/FORBIDDEN/);
    assert.equal((await workshop.author.verify(reviewId)).verified,true);
    assert.deepEqual(workshop.reviewer.inbox(),[]);
    await workshop.author.authorize(published.version,60000);
    assert.equal(await hash(await workshop.frame()),published.frameHash);
  });
  assert.equal(browser.contexts().length,0);
  console.log(JSON.stringify({worldId,chromium:browser.version(),publishedVersion:published.version,frameHash:published.frameHash,
    privateDraftHashDifferent:privateHash!==published.frameHash,reviewVerified:true,restoredDraft:true,restoredPublicationExplicitGrant:true,
    reviewerNoDraft:true,roleScopeDenied:true,lifePage:process.argv.includes('--life-page'),screenBaseline,publishedPixels,clearedPixels,expiredPixels,browserContexts:browser.contexts().length}));
}finally{
  for(const timer of heartbeats)clearInterval(timer);
  for(const child of children)child.kill();
  for(const c of clients.reverse())await c.close().catch(()=>{});
  await server?.close();await web?.close();await browser?.close();await rm(directory,{force:true,recursive:true});
}
