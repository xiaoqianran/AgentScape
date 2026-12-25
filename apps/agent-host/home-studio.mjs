// Start the existing local Studio server and the built interactive-home desk first.
import {chromium} from '@playwright/test';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {access,mkdir,open,unlink} from 'node:fs/promises';
import {openHomeStudio} from './HomeStudioPages.mjs';
import {ownerScopeHash} from './OwnerSnapshotFile.mjs';

let [studioOrigin,homeOrigin,actorId='helper']=process.argv.slice(2);
if(!studioOrigin||!homeOrigin)throw Error('Usage: node apps/agent-host/home-studio.mjs <studio-loopback-origin> <home-loopback-origin> [resident-id]');
const servers=[];
const worldId='interactive-home',directory=join(homedir(),'.agentscape','private-homes');
await mkdir(directory,{recursive:true,mode:0o700});
const lock=join(directory,ownerScopeHash(worldId,actorId)+'.lock');
const file=await open(lock,'wx',0o600).catch(e=>{if(e.code!=='EEXIST')throw e;throw Error('Resident in use. After an unclean shutdown, stop the previous host before removing its .lock file in ~/.agentscape/private-homes.');});
let browser,session;
try{
  await file.writeFile(String(process.pid));await file.close();
  if(studioOrigin==='--built'){
    const root=fileURLToPath(new URL('../../',import.meta.url)),house=resolve(homeOrigin);
    await Promise.all([access(join(root,'dist/studio/index.html')),access(join(house,'dist/desk.html'))]);
    const {preview}=await import('vite');
    for(const folder of [root,house]){
      const s=await preview({root:folder,configFile:false,preview:{host:'127.0.0.1',port:0}});servers.push(s);
    }
    [studioOrigin,homeOrigin]=servers.map(s=>'http://127.0.0.1:'+s.httpServer.address().port);
  }
  browser=await chromium.launch({headless:false,executablePath:process.env.CHROMIUM_PATH||undefined});
  let modalComputer;
  if(process.env.AGENTSCAPE_MODAL_APP){
    const {modalSessionProvider}=await import('../../services/workspace-providers/modal-sandbox/index.mjs');
    const {MODAL_HOST_PYTHON:python,AGENTSCAPE_MODAL_APP:app,AGENTSCAPE_MODAL_VOLUME:volume,AGENTSCAPE_HOME_ACCOUNT:account}=process.env;
    if(!volume||!account)throw Error('Configure a dedicated private Modal Volume and local operator account');
    modalComputer={account,provider:modalSessionProvider({python,app,volume})};
  }
  session=await openHomeStudio(browser,{studioOrigin,homeOrigin,directory,actorId,worldId,modalComputer});
  console.log('Studio → Agent → 打开居民工作台。关闭 Studio 窗口以退出。');
  await new Promise(r=>{session.studio.once('close',r);browser.once('disconnected',r);process.once('SIGINT',r);process.once('SIGTERM',r);});
}finally{try{await session?.close();}finally{await browser?.close();await Promise.allSettled(servers.map(s=>s.close()));await unlink(lock);}}
