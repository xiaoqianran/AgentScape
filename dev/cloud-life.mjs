// Opt-in loopback host. Secrets, role tokens and keyboard authority stay in Node.
import {randomBytes,randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {resolve,join} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {preview} from 'vite';
import {writeFile} from 'node:fs/promises';
import {design,renderProject} from '../apps/agent-host/FreeStudio.mjs';
import {nextCreativeStep} from '../apps/life/domain/residents/ResidentPlanner.mjs';
import sharp from 'sharp';
import {chromium} from 'playwright';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../apps/mcp-server/main.mjs';
import {cloudConfig,cloudDesk} from '../apps/agent-host/CloudDesk.mjs';
import {createCloudPage} from '../apps/agent-host/CloudArtist.mjs';
import {withLifeWorkshop} from '../apps/life/domain/workshop/LifeWorkshop.mjs';
import {bindLifeWorkshopPage} from '../apps/life/domain/workshop/WorkshopPage.mjs';

if(!process.argv.includes('--live'))throw Error('Use --live for billable sessions');
const config=cloudConfig(process.env),test=process.argv.includes('--verify');
const directory=resolve(homedir(),'.agentscape',test?'t-'+randomUUID().slice(0,8):'cloud-workshop');
const owner=test?'test-'+randomUUID():'local-life-owner',token=randomBytes(32).toString('hex');
let browser,web,desk,workshop,heartbeat,terminal;
const clients=[];
const server=await startServer({port:0,root:join(directory,'mcp'),dataRoot:join(directory,'assets'),
  tokens:[{identity:owner,token}],registerActorExtensions(s,r){workshop?.registerActor(s,r);desk?.register(s,r);}});
async function connect(secret,path='/actor-mcp'){
  const c=new Client({name:'cloud-life',version:'1'});clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.port+path),
    {requestInit:{headers:{Authorization:'Bearer '+secret}}}));
  return async(name,args={})=>{
    const r=await c.callTool({name,arguments:args},undefined,{timeout:320000});
    if(r.isError)throw Error('Tool failed: '+name);
    const item=r.content[0];
    return item.type==='image'?item.data:JSON.parse(item.text);
  };
}
try{
  web=await preview({configFile:false,build:{outDir:'.tmp/cloud-life-dist'},preview:{host:'127.0.0.1',port:0},logLevel:'error'});
  const origin='http://127.0.0.1:'+web.httpServer.address().port;
  browser=await chromium.launch({channel:'chrome',headless:test});
  const page=await browser.newPage();
  const notify=await bindLifeWorkshopPage(page,{origin,capture:async()=>{
    if(!desk?.room)return workshop.frame();
    const raw=await desk.capture().arrayBuffer();
    const png=await sharp(Buffer.from(raw)).resize(480,250,{fit:'contain'}).png().toBuffer();
    return new Blob([png],{type:'image/png'});
  }});
  await page.addInitScript(()=>{globalThis.lifeCloudShift=true;});
  await page.goto(origin+'/apps/life/');
  const state=v=>page.waitForFunction(value=>document.querySelector('#workshop-status')?.dataset.workshopState===value,v,{timeout:60000});
  await state('no-signal');
  const admin=await connect(token,'/mcp');
  const session=server.studioBridge.registerAuto(randomUUID(),'life-district','cloud-'+randomUUID());
  const {worldSessionId,studioToken}=session;
  heartbeat=setInterval(()=>server.studioBridge.heartbeat(worldSessionId,studioToken),10000);
  await admin('studio_session_status',{worldSessionId});
  const grant=actorId=>admin('studio_actor_grant',{worldSessionId,actorId,ttlSeconds:900});
  const a=await grant('creation_artist'),b=await grant('creation_critic');
  const roles=server.actorBindings;
  const pair={roles,authorRole:roles.authenticate(a.token),reviewerRole:roles.authenticate(b.token)};
  let viewer;
  async function clearViewer(){
    const target=viewer;viewer=null;
    if(target&&!target.isClosed())await target.close();
  }
  async function displayReview(png){
    if(!png)throw Error('Missing reviewer frame');
    if(!viewer||viewer.isClosed())viewer=await browser.newPage();
    await viewer.setContent('<title>AgentScape · 审核员只读预览</title><body style="margin:0;background:#131b27"><img style="max-width:100%"></body>');
    await viewer.locator('img').evaluate((img,data)=>{img.src='data:image/png;base64,'+data;return img.decode();},png);
  }
  desk=cloudDesk({...config,...pair,notify,clearViewer});
  console.log('Role pair ready');
  await withLifeWorkshop({directory,browser,workspaceBrowserOptions:{channel:'chrome'},...pair,onDisplay:active=>desk.room?undefined:notify(active)},async api=>{
    workshop=api;
    const call=await connect(a.token),review=await connect(b.token);
    let latest,reviewId,draft;
    async function frame(){
      const png=await call('home_computer_desktop',{profile:'linux-desktop',op:{action:'frame'}});
      if(desk.reviewing)await displayReview(await review('home_shared_frame'));
      return png;
    }
    const step=async action=>console.log(action,await page.evaluate(s=>lifeCloudStep(s),action));
    async function shift(task){
      if(!task.trim())throw Error('Brief required');
      const facts=new Set();
      let png;
      await call('home_computer_close');
      await api.author.revoke();
      try{
        for(let action;(action=nextCreativeStep(facts));){
          if(!roles.active(pair.authorRole))throw Error('Expired artist');
          if(action==='create'){
            const project=await design(task);
            await writeFile(join(directory,randomUUID()+'.json'),JSON.stringify(project),{mode:0o600,flag:'wx'});
            png=await renderProject(project);
            await desk.artwork(png);
            console.log('Rendered',Object.keys(project.files));
          }else if(action==='invite'){
            await desk.share('reviewer');
            const received=await review('home_shared_frame');
            if(received!==png)throw Error('Review delivery failed');
            await displayReview(received);
            console.log('Review delivered');
            await page.waitForTimeout(2000);
          }else if(action==='exhibit'){
            await desk.share('room');await state('published');
            console.log('Exhibited');
          }else await step(action);
          facts.add(({arrive:'atDesk',sit:'seated',create:'rendered',invite:'reviewed',exhibit:'shown',stand:'standing',leave:'outside'})[action]);
        }
      }finally{
        if(facts.has('seated')&&!facts.has('standing'))await step('stand');
        if(facts.has('atDesk')&&!facts.has('outside'))await step('leave');
      }
    }
    async function command(cmd,arg=''){
      switch(cmd){
        case 'shift':await shift(arg);break;
        case 'research': {
          const {untrusted}=await call('home_browser_read',{url:arg});
          await desk.hide();await call('home_computer_close');
          draft=await createCloudPage('Public reference card',call,process.env,untrusted.text.slice(0,2500));
          console.log('Reference saved and reopened');
          return;
        }
        case 'make':
          await desk.hide();await call('home_computer_close');
          draft=await createCloudPage(arg,call);
          console.log('Saved and reopened',Buffer.byteLength(draft));
          break;
        case 'import':
          if(!draft)throw Error('Run make first');
          {const before=await api.author.read();await api.author.save(draft);
          try{await api.author.preview();}catch(error){await api.author.save(before);throw error;}}console.log('Private preview OK');break;
        case 'publish':
          latest=await api.author.publish();console.log('Published',latest.version);break;
        case 'show':
          await desk.hide();await api.author.authorize(latest.version,60000);await state('published');break;
        case 'hide':
          await desk.hide();await clearViewer();await api.author.revoke();await state('no-signal');break;
        case 'offer':
          reviewId=randomUUID();await api.author.offerReview(reviewId,latest.version);
          await review('home_review_accept',{id:reviewId});
          await desk.hide();await displayReview(await review('home_review_read',{id:reviewId}));
          console.log('Reviewer received publication');break;
        case 'reply': {
          await review('home_review_reply',{id:reviewId,verdict:arg});
          const receipt=await call('home_review_verify',{id:reviewId});
          if(!receipt.verified)throw Error('Unverified reply');
          await clearViewer();console.log('Verified',receipt.reply.verdict);break;
        }
        case 'read': console.log(JSON.stringify((await call('home_browser_read',{url:arg})).untrusted));break;
        case 'frame': await frame();break;
        case 'input':
          await call('home_computer_desktop',{profile:'linux-desktop',op:JSON.parse(arg)});await frame();break;
        case 'mirror':
          await api.author.revoke();await frame();await desk.share('room');await state('published');break;
        case 'share':
          await frame();await desk.share('reviewer');
          await displayReview(await review('home_shared_frame'));break;
        case 'close': await call('home_computer_close');break;
        default:throw Error('Unknown command');
      }
      console.log(cmd,'OK');
    }
    if(process.argv.includes('--shift-test')){
      await shift('Create an interactive orbital garden using HTML CSS gradients and JavaScript Canvas.');
      return;
    }
    if(process.argv.includes('--walk-test')){
      for(const step of ['arrive','sit','stand','leave'])console.log(step,await page.evaluate(s=>lifeCloudStep(s),step));
      return;
    }
    if(test){
      if(process.argv.includes('--browser-test'))await command('read','https://example.com/');
      if(!process.argv.includes('--desktop-only')){
        await command('make','Create a night blue exhibition poster for Moon Garden.');
        for(const name of ['import','publish','show','offer'])await command(name);
        await command('reply','changes-requested');await command('hide');
      }
      if(!process.argv.includes('--cli-only')){
        await command('mirror');await command('input','{"action":"type","text":"AgentScape"}');
        await command('share');await command('hide');
        let denied=false;try{await review('home_shared_frame');}catch{denied=true;}
        if(!denied)throw Error('Share still active');
        await command('close');
      }
      return;
    }
    terminal=createInterface({input:process.stdin,output:process.stdout});
    page.once('close',()=>terminal.close());
    console.log('shift <task> | make <task> | import | publish | show | offer | reply approve/changes-requested | research <url> | read <url> | frame | input <JSON> | mirror | share | hide | close | quit');
    for await(const line of terminal){
      const [cmd,...args]=line.trim().split(' ');
      if(cmd==='quit')break;
      try{await command(cmd,args.join(' '));}catch(e){console.error(e.message);}
    }
  });
}finally{
  clearInterval(heartbeat);terminal?.close();
  try{await desk?.dispose();}finally{
    await Promise.allSettled(clients.map(c=>c.close()));
    await Promise.allSettled([server.close(),browser?.close(),web?.close()]);
  }
}
