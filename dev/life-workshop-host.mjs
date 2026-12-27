// Trusted local desktop operator, one controlled browser page. No public HTTP authoring API.
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {readFile} from 'node:fs/promises';
import {createInterface} from 'node:readline/promises';
import {stdin,stdout} from 'node:process';
import {preview} from 'vite';
import {existsSync} from 'node:fs';
import {chromium} from 'playwright';
import {StudioLiveBridge} from '../apps/mcp-server/StudioLiveBridge.js';
import {ActorRoleRegistry} from '../apps/mcp-server/ActorRoleRegistry.js';
import {withLifeWorkshop} from '../apps/life/domain/workshop/LifeWorkshop.mjs';
import {bindLifeWorkshopPage} from '../apps/life/domain/workshop/WorkshopPage.mjs';

const directory=resolve(process.argv[2]??'.tmp/life-workshop-private');
const worldId='life-district',owner='local-life-owner';
let browser,web,terminal,page,heartbeat,workshop,bridge,session;
try{
  if(!existsSync(resolve('dist/apps/life/index.html')))throw Error('请先 npm run build 构建 Life 玩家页面。');
  web=await preview({root:resolve('.'),configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:0},logLevel:'error'});
  const origin='http://127.0.0.1:'+web.httpServer.address().port;
  browser=await chromium.launch({channel:'chrome',headless:false});
  page=await browser.newPage();
  const notify=await bindLifeWorkshopPage(page,{origin,capture:()=>{
    if(!workshop)throw Error('LIFE_WORKSHOP_UNAVAILABLE');return workshop.frame();
  }});
  await page.goto(origin+'/apps/life/');
  await page.waitForFunction(()=>document.querySelector('#workshop-status')?.dataset.workshopState==='no-signal',null,{timeout:90000});
  // Local review authority, never a claim of an actor-movement bridge or physical task.
  bridge=new StudioLiveBridge();const roles=new ActorRoleRegistry(bridge);
  session=bridge.registerAuto(randomUUID(),worldId,'workshop-'+randomUUID());
  bridge.status(owner,session.worldSessionId);
  const role=actorId=>roles.authenticate(roles.grant(owner,{worldSessionId:session.worldSessionId,actorId,ttlSeconds:3600}).token);
  const authorRole=role('creation_artist'),reviewerRole=role('creation_critic');
  heartbeat=setInterval(()=>{try{bridge.heartbeat(session.worldSessionId,session.studioToken);}catch{}},10000);heartbeat.unref();
  terminal=createInterface({input:stdin,output:stdout});
  await withLifeWorkshop({directory,browser,workspaceBrowserOptions:{channel:'chrome'},roles,authorRole,reviewerRole,onDisplay:notify},async api=>{
    workshop=api;let latest;
    page.once('close',()=>terminal.close());
    console.log('Life 创作工作室：draft <HTML文件路径> | publish | show [版本hash] | hide | review approve|changes-requested | quit');
    console.log('私稿仅保存至本机指定目录，show 显式授权显示60秒；review 是本地人工替代策略，不请求付费模型。');
    while(!page.isClosed()){
      let line;try{line=(await terminal.question('workshop> ')).trim();}catch{break;}
      const space=line.indexOf(' '),cmd=space<0?line:line.slice(0,space),arg=space<0?'':line.slice(space+1).trim();
      try{
        if(cmd==='quit')break;
        if(cmd==='draft'){if(!arg)throw Error('需要 HTML 文件路径');await api.author.save(await readFile(resolve(arg),'utf8'));console.log('私稿已保存。');}
        else if(cmd==='publish'){latest=await api.author.publish();console.log('已保存不可变版本，尚未展出：'+latest.version);}
        else if(cmd==='show'){const version=arg||latest?.version;if(!version)throw Error('需要明确版本');await api.author.authorize(version,60000);console.log('已授权展出60秒。');}
        else if(cmd==='hide'){await api.author.revoke();console.log('授权已撤销。');}
        else if(cmd==='review'){
          if(!latest)throw Error('先发布一个版本');
          const id=randomUUID();await api.author.offerReview(id,latest.version);await api.reviewer.accept(id);
          await api.reviewer.read(id);if(!['approve','changes-requested'].includes(arg))throw Error('请明确人工审核结论');await api.reviewer.reply(id,arg);
          console.log(JSON.stringify(await api.author.verify(id)));
        }else console.log('未知命令。');
      }catch(error){console.error(error.code||error.message);}
    }
  });
}finally{
  workshop=undefined;clearInterval(heartbeat);terminal?.close();
  if(session)bridge.disconnect(session.worldSessionId,'LIFE_WORKSHOP_CLOSED');
  await browser?.close();await web?.close();
}
