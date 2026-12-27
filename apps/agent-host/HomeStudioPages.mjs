import {homeStudioComputer} from './HomeStudioComputer.mjs';
import {openWorkspaceRenderer} from '../../services/workspace-providers/local-browser.mjs';
import {readFile} from 'node:fs/promises';
import {createHomeStudio} from './HomeStudio.mjs';
import {bindHomeTVs} from '../../examples/interactive-home/tv-viewer.mjs';

const privateURL='https://home-workbench.invalid/';
const origin=v=>{const u=new URL(v);if(u.origin!==v||u.protocol!=='http:'||!['127.0.0.1','localhost'].includes(u.hostname))
  throw Error('Expected loopback origin');return v;};
const main=(p,f)=>!p.isClosed()&&p.mainFrame()===f;
// Studio can only focus this operator's workbench. Never give same-origin scene scripts private tools.
export async function openHomeStudio(browser,{studioOrigin,homeOrigin,workspaceBrowser,modalComputer,onError=()=>{},...options}){
  origin(studioOrigin);origin(homeOrigin);
  const contexts=[],fresh=async()=>{const c=await browser.newContext({serviceWorkers:'block'});contexts.push(c);return c;};
  let viewer,clear,panel,studio,home,opening,worker,desk;
  const isViewer=p=>{const u=new URL(p.url());return u.origin===homeOrigin&&u.pathname==='/desk.html';};
  async function screenRefresh(p){
    if(!p||p.isClosed()||!isViewer(p))return;
    await p.waitForFunction(()=>document.querySelector('#room-tvs:not(:disabled)'),null,{polling:100,timeout:15000});
    if(!p.isClosed()&&isViewer(p))await p.evaluate(()=>document.querySelector('#room-tvs')?.click());
  }
  async function close(){try{await desk?.close();}finally{await Promise.allSettled(contexts.map(c=>c.close()));try{await home?.close();}finally{await worker?.close();}}}
  try{
    // Keep passive off-screen captures independent of the foreground Studio/TV WebGL compositor.
    worker=await openWorkspaceRenderer(browser,{workspaceBrowser,launchOptions:{executablePath:process.env.CHROMIUM_PATH||undefined}});
    const renderer=worker.browser;
    home=await createHomeStudio(renderer,{...options,onDisplay:async(id,active)=>{
      if(!viewer||viewer.isClosed())return;
      if(active)await screenRefresh(viewer);
      else try{await clear(id);}catch{await viewer.close().catch(()=>{});}
    }});
    async function openViewer(){
      if(!viewer||viewer.isClosed()){
        const ctx=await fresh();viewer=await ctx.newPage();viewer.once('close',()=>{void ctx.close().catch(()=>{});});
        const p=viewer;
        p.on('framenavigated',f=>{if(main(p,f)&&!isViewer(p))void p.close().catch(()=>{});});
        clear=await bindHomeTVs(viewer,{origin:homeOrigin,capture:{'tv-a':()=>home.frame('tv-a'),'tv-b':()=>home.frame('tv-b')}});
        viewer.on('load',()=>{void viewer.waitForFunction(()=>typeof window.observeHomeTVs==='function')
          .then(()=>screenRefresh(viewer)).catch(()=>{});});
        await viewer.goto(homeOrigin+'/desk.html');
      }
      await viewer.bringToFront();
    }
    const operator=await fresh();
    const headers={'cache-control':'no-store','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"};
    await operator.route('**/*',async route=>{
      const url=route.request().url();
      if(![privateURL,privateURL+'panel.js',privateURL+'computer.js'].includes(url))return route.abort();
      const script=url.endsWith('.js'),file=url.endsWith('/computer.js')?'home-computer.js':script?'home-workbench.js':'home-workbench.html';
      return route.fulfill({contentType:script?'application/javascript':'text/html; charset=utf-8',headers,
        body:await readFile(new URL('../studio/agent/'+file,import.meta.url))});
    });
    async function openPanel(){
      if(!panel||panel.isClosed()){
        panel=await operator.newPage();const p=panel;
        const mine=modalComputer&&homeStudioComputer(modalComputer.provider,{account:modalComputer.account,
          worldId:options.worldId??'interactive-home',actorId:options.actorId??'helper'});
        desk=mine;p.once('close',()=>{void mine?.close().catch(()=>{});});
        await p.exposeBinding('homeCommand',async({frame},action,value)=>{
          if(!main(p,frame)||frame.url()!==privateURL)throw Error('HOME_STUDIO_UNAVAILABLE');
          try{if(action==='computerAvailable')return !!mine;
            if(action==='computer'){if(!mine)throw Error();return await mine.execute(value?.action,value?.input);}
            return action==='view'?await openViewer():await home.execute(action,value);}
          catch(e){onError(typeof e?.code==='string'&&/^[A-Z_]+$/.test(e.code)?e.code:'HOME_STUDIO_UNAVAILABLE');throw Error('HOME_STUDIO_UNAVAILABLE');}
        });
        await p.goto(privateURL);
      }
      await panel.bringToFront();
    }
    studio=await(await fresh()).newPage();
    await studio.exposeBinding('openLocalHomeDesk',async({frame})=>{
      if(!main(studio,frame)||new URL(frame.url()).origin!==studioOrigin||new URL(frame.url()).pathname!='/studio/')return;
      if(!opening)opening=openPanel().finally(()=>{opening=null;});
      await opening;
    });
    await studio.goto(studioOrigin+'/studio/?page=agent');
    return {studio,close};
  }catch(e){await close();throw e;}
}
