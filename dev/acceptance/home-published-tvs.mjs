// Usage: node dev/acceptance/home-published-tvs.mjs <independently built desk consumer> [screenshot.png | --show]
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {chromium} from '@playwright/test';
import sharp from 'sharp';
import {createAgentComputerHost} from '../../apps/agent-host/AgentComputer.mjs';
import {bindAgentCreativeTool} from '../../apps/agent-host/AgentCreativeTool.mjs';
import {bindAgentArtifactFile} from '../../apps/agent-host/AgentArtifactFile.mjs';
import {bindHomeResident} from '../../apps/agent-host/HomeResident.mjs';
import {createHomePublication} from '../../apps/agent-host/HomePublication.mjs';
import {bindHomeTVs} from '../../examples/interactive-home/tv-viewer.mjs';

const [consumerArg,shot,phase,directory]=process.argv.slice(2);
if(!consumerArg) throw Error('Pass the built external desk consumer directory');
const consumer=resolve(consumerArg), hash=b=>createHash('sha256').update(b).digest('hex');
if(!phase) {
  const root=await mkdtemp(join(tmpdir(),'agentscape-two-tvs-'));
  try{
    const run=stage=>{
      const r=spawnSync(process.execPath,[fileURLToPath(import.meta.url),consumer,shot||'',stage,root],
        {encoding:'utf8',timeout:shot==='--show'?600000:180000});
      assert.equal(r.status,0,r.error?.message||r.stderr||r.stdout);
      return JSON.parse(r.stdout.trim().split('\n').at(-1));
    };
    const first=run('publish'),second=run('restore');
    assert.notEqual(first.pid,second.pid);
    assert.equal(first.version,second.version);assert.equal(first.publishedPNG,second.publishedPNG);
    assert.equal(first.tvPixels,second.tvPixels);
    console.log(JSON.stringify({first,second,identicalPNGAcrossRestart:true}));
  }finally{await rm(root,{recursive:true,force:true});}
}else{
  const req=createRequire(join(consumer,'package.json'));
  const modules=await realpath(join(consumer,'node_modules'));
  assert.ok(modules.startsWith(await realpath(consumer)),'Expected physical consumer install, not repository symlink');
  for(const pkg of ['vite','agentscape3d','agentscape3d-engine','agentscape3d-extras/display']){
    assert.ok((await realpath(req.resolve(pkg))).startsWith(modules),'Package must resolve inside consumer: '+pkg);
  }
  const {preview}=await import(pathToFileURL(req.resolve('vite')).href);
  const server=await preview({root:consumer,configFile:join(consumer,'desk.vite.config.js'),preview:{host:'127.0.0.1',port:0}});
  const show=shot==='--show' && phase==='restore';
  const browser=await chromium.launch({headless:!show,executablePath:process.env.CHROMIUM_PATH||undefined,
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const worldId='interactive-home',actorId='helper',principal={},tvA={},tvB={};
  const options={directory,worldId,actorId,principal},resident=bindHomeResident(options);
  const host=createAgentComputerHost(browser,{owners:[{actorId,principal}],creative:true,ttlMs:240000});
  const pub=await createHomePublication(host,{...options,displays:[
    {worldId,displayId:'tv-a',principal:tvA},{worldId,displayId:'tv-b',principal:tvB}]});
  const draft=bindAgentArtifactFile(host,options),origin='http://127.0.0.1:'+server.httpServer.address().port;
  const result={pid:process.pid,chromium:browser.version()};
  try{
    const ctx=await browser.newContext({viewport:{width:1200,height:820},serviceWorkers:'block'});
    const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    const clear=await bindHomeTVs(page,{origin,capture:{'tv-a':()=>pub.frame(tvA),'tv-b':()=>pub.frame(tvB)}});
    await page.goto(origin+'/desk.html?cup=kitchen');
    await page.waitForFunction(()=>window.observeHomeDesk||document.querySelector('#note')?.dataset.error,null,{timeout:90000});
    assert.equal(await page.locator('#note').getAttribute('data-error'),null);
    await assert.rejects(()=>page.evaluate(()=>window.homeTVFrame('not-a-screen')),/HOME_TV_UNAVAILABLE/);
    assert.equal(await page.locator('#artifact').isVisible(),false); // no private draft viewer in this Home
    const refresh=async()=>{
      await page.getByRole('button',{name:'Refresh room TVs'}).click();
      await page.waitForFunction(()=>!document.querySelector('#room-tvs').disabled);
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      return page.evaluate(()=>window.observeHomeTVs());
    };
    const pixel=async({x,y})=>{
      const image=await page.screenshot({clip:{x:Math.round(x)-3,y:Math.round(y)-3,width:6,height:6}});
      const raw=await sharp(image).removeAlpha().raw().toBuffer();
      const rgb=[0,1,2].map(k=>Math.round(raw.filter((_,i)=>i%3===k).reduce((a,b)=>a+b,0)/(raw.length/3)));
      return {rgb,sha:hash(raw)};
    };
    const base=await refresh();assert.equal(base['tv-a'].state,'no signal');assert.equal(base['tv-b'].state,'no signal');
    const blankA=await pixel(base['tv-a']),blankB=await pixel(base['tv-b']);
    const preview={path:'bulletin.html',stylePath:'bulletin.css'};
    const config={roomId:'study',workspaceId:'helper-workspace',adapterId:'pi',modelId:'offline-a'};
    const runFor=(state)=>bindAgentCreativeTool(host,{actorId:state.residentId,principal});
    let state=await resident.open(principal,config),tool=runFor(state);
    await tool.execute({action:'open'});
    const write=(path,content)=>tool.execute({action:'write',path,content});
    const digest=async display=>hash(Buffer.from(await (await pub.frame(display)).arrayBuffer()));
    if(phase==='publish'){
      // Compose a new page for this run, not a checked-in HTML file or a supplied screenshot.
      const edition=randomUUID().slice(0,8);
      await write(preview.path,'<main><small>HOUSE JOURNAL / '+edition+'</small><h1>Late light</h1><p>Tonight: sketch the house from the garden.</p></main>');
      await write(preview.stylePath,'body {background-color:#ca6836;color:#ffffff;} main {padding:12px;} h1 {font-size:48px;margin:10px;}');
      assert.match((await tool.execute({action:'preview',...preview})).text,/Late light/);
      const authored=hash(Buffer.from((await tool.execute({action:'frame'})).data,'base64'));
      const receipt=await pub.publish(principal,preview);
      assert.equal(receipt.frameHash,authored);result.version=receipt.version;
      const grant=()=>pub.grant(principal,{displayId:'tv-a',version:receipt.version,expiresAt:Date.now()+300000});
      await grant();const shown=await refresh();
      const before=await pixel(shown['tv-a']);assert.equal(shown['tv-a'].state,'published');assert.notEqual(before.sha,blankA.sha);
      const next=await resident.select(principal,{adapterId:'dsh',modelId:'offline-b'});
      assert.deepEqual(next,{...state,adapterId:'dsh',modelId:'offline-b'});result.residentId=next.residentId;result.selection=next.adapterId;
      tool=runFor(next);assert.match((await tool.execute({action:'read',path:preview.path})).content,new RegExp(edition));
      await write(preview.path,'<main><h1>Private midnight revision</h1></main>');
      await write(preview.stylePath,'body {background-color:#31899c;color:white;}');
      assert.match((await tool.execute({action:'preview',...preview})).text,/Private midnight revision/);
      assert.notEqual(hash(Buffer.from((await tool.execute({action:'frame'})).data,'base64')),authored);
      await draft.save();const unchanged=await refresh();
      assert.equal((await pixel(unchanged['tv-a'])).sha,before.sha);
      await pub.revoke(principal,'tv-a');await clear('tv-a');
      await page.waitForFunction(()=>window.observeHomeTVs()['tv-a'].state==='no signal');
      assert.deepEqual(await pixel((await refresh())['tv-a']),blankA);
      await assert.rejects(()=>pub.frame(tvA));await grant(); // explicit new owner grant before restart
      result.draftIsolation=true;result.revokedFallback=true;
    }else{
      assert.equal(state.adapterId,'dsh');assert.equal(state.modelId,'offline-b');
      await draft.load();
      assert.match((await tool.execute({action:'preview',...preview})).text,/Private midnight revision/);
      await pub.restore(principal);
      await assert.rejects(()=>pub.frame(tvA)); // no runtime authority survives this new process
      result.version=(await pub.resume(principal,'tv-a')).version;result.residentId=state.residentId;result.selection=state.adapterId;
    }
    await assert.rejects(()=>pub.frame(tvB));
    const shown=await refresh(),a=await pixel(shown['tv-a']),b=await pixel(shown['tv-b']);
    assert.equal(shown['tv-a'].state,'published');assert.equal(shown['tv-b'].state,'no signal');
    assert.ok(a.rgb[0]>a.rgb[2]+70 && a.rgb[0]>a.rgb[1]+45,JSON.stringify(a));
    assert.deepEqual(b,blankB);
    result.publishedPNG=await digest(tvA); result.tvPixels=a.sha; result.rgbA=a.rgb; result.rgbB=b.rgb;
    assert.deepEqual(errors,[]);result.pageErrors=errors;
    if(shot && shot!=='--show' && phase==='restore')await page.screenshot({path:shot});
    if(show)await page.waitForEvent('close',{timeout:0});
    console.log(JSON.stringify(result));
  }finally{try{await pub.close();await host.close();}finally{await browser.close();await server.close();}}
}
