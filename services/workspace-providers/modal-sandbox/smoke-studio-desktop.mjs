// Explicit live test. Host supplies a unique app/volume and the prebuilt Studio and home folders.
import {openHomeStudio} from '../../../apps/agent-host/HomeStudioPages.mjs';
import {modalSessionProvider} from './index.mjs';
import {chromium} from '@playwright/test';
import {preview} from 'vite';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const [flag,profile]=process.argv.slice(2),env=process.env;
if(flag!=='--live'||!['linux-cli','linux-desktop','windows-desktop'].includes(profile)||!/^as-desk-test-[a-f0-9]+$/.test(env.AGENTSCAPE_MODAL_APP)||env.AGENTSCAPE_MODAL_APP!==env.AGENTSCAPE_MODAL_VOLUME)
  throw Error('Explicit --live, supported profile and dedicated smoke resources required');
const servers=[],dir=await mkdtemp(join(tmpdir(),'as-private-studio-')),log=x=>console.log(JSON.stringify(x));
let browser,session;
try{
  const urls=[];
  for(const folder of [env.AGENTSCAPE_STUDIO_ROOT,env.AGENTSCAPE_HOME_ROOT]){
    const s=await preview({root:folder,configFile:false,preview:{host:'127.0.0.1',port:0}});servers.push(s);
    urls.push('http://127.0.0.1:'+s.httpServer.address().port);
  }
  browser=await chromium.launch({headless:true,executablePath:env.CHROMIUM_PATH});
  const provider=modalSessionProvider({python:env.MODAL_HOST_PYTHON,app:env.AGENTSCAPE_MODAL_APP,volume:env.AGENTSCAPE_MODAL_VOLUME});
  session=await openHomeStudio(browser,{studioOrigin:urls[0],homeOrigin:urls[1],directory:dir,worldId:'desktop-smoke',actorId:'alice',
    modalComputer:{account:'test-owner',provider},onError:code=>log({code})});
  await session.studio.getByRole('button',{name:'打开居民工作台'}).click({timeout:45000});
  let panel;for(let i=0;i<150&&!panel;i++){panel=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url()==='https://home-workbench.invalid/');if(!panel)await new Promise(r=>setTimeout(r,100));}
  assert(panel,'operator workbench opened');panel.setDefaultTimeout(45000);
  await panel.locator('#private-computer').waitFor();
  await panel.getByRole('button',{name:'查看访客画面'}).click();
  await panel.waitForFunction(()=>document.querySelector('output').textContent.includes('访客画面'));
  const visitor=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().endsWith('/desk.html'));
  assert(visitor);assert.equal(await visitor.evaluate(()=>typeof window.homeCommand),'undefined');
  assert.equal(await session.studio.evaluate(()=>typeof window.homeCommand),'undefined');log({profile,visitorAuth:'no private binding',studioShellAuth:'no private binding'});
  const btn=async selector=>{await panel.locator(selector).click();await panel.waitForFunction(()=>!document.querySelector('#private-computer').disabled,{}, {timeout:310000});
    const msg=await panel.locator('#computer-result').textContent();assert(!msg.includes('未确认'),msg);};
  const g=panel.locator('#desktop-frame');
  await panel.locator('#guest').selectOption(profile);await btn('#connect-computer');
  if(profile==='linux-cli'){
    await btn('#run-computer');assert.match(await panel.locator('#computer-result').textContent(),/退出码 0\s+2\b/);log({profile,python:'1+1=2'});
  }else{
    await g.waitFor();const read=async()=>Buffer.from((await g.getAttribute('src')).split(',')[1],'base64');
    // Allow the native editor to get focus after the desktop manager starts.
    await new Promise(r=>setTimeout(r,2000));await btn('#capture');const before=await read();await writeFile(join(dir,'before.png'),before);
    const b=await g.boundingBox();await g.click({position:{x:Math.floor(b.width*.42),y:Math.floor(b.height*.38)}});
    await panel.waitForFunction(()=>!document.querySelector('#private-computer').disabled);
    await btn('[data-key="selectAll"]');const marker='AGENTSCAPE-'+profile.toUpperCase()+'-'+env.AGENTSCAPE_MODAL_APP;
    await panel.locator('#type-text').fill(marker);await btn('#send-text');await btn('[data-key="save"]');
    await btn('#capture');const after=await read();await writeFile(join(dir,'after.png'),after);assert(!before.equals(after));
    log({profile,dir,width:after.readUInt32BE(16),height:after.readUInt32BE(20),marker,before:createHash('sha256').update(before).digest('hex'),after:createHash('sha256').update(after).digest('hex')});
  }
  await btn('#close-computer');assert.match(await panel.locator('#computer-result').textContent(),/释放/);
}finally{try{await session?.close();}finally{await browser?.close();await Promise.allSettled(servers.map(s=>s.close()));}}
