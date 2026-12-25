import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from '@playwright/test';

// Real managed-Life browser acceptance (no Studio, no LLM, no paid service).
// Optional existing authorized isolated-note sample pack: AGENTSCAPE_MUSIC_PACK=...
process.env.VITEST='1'; // prevent the optional local LLM gateway from starting
const server=await createServer({server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
let browser;
try{
  await server.listen();
  const url='http://127.0.0.1:'+server.httpServer.address().port;
  browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const errors=[];
  page.on('pageerror',error=>{errors.push(error.message);console.error(error.message);});
  page.on('console',message=>{if(message.type()==='error')console.error(message.text());});
  await page.addInitScript(()=>{
    window.probe={osc:0,sample:0,peak:0,analyser:null};
    const osc=OscillatorNode.prototype.start,sample=AudioBufferSourceNode.prototype.start;
    OscillatorNode.prototype.start=function(...args){window.probe.osc++;return osc.apply(this,args);};
    AudioBufferSourceNode.prototype.start=function(...args){window.probe.sample++;return sample.apply(this,args);};
    const connect=AudioNode.prototype.connect;
    AudioNode.prototype.connect=function(destination,...args){
      const result=connect.call(this,destination,...args);
      if(destination instanceof AudioDestinationNode&&!window.probe.analyser){
        const analyser=this.context.createAnalyser();
        connect.call(this,analyser);
        window.probe.analyser=analyser;
        const samples=new Float32Array(analyser.fftSize);
        setInterval(()=>{analyser.getFloatTimeDomainData(samples);for(const value of samples)window.probe.peak=Math.max(window.probe.peak,Math.abs(value));},15);
      }
      return result;
    };
  });
  await page.route(url+'/__life-music-test.html',route=>route.fulfill({
    status:200,contentType:'text/html',
    body:`<!doctype html><meta charset="utf-8"><style>body{margin:0}#viewport{width:100vw;height:80vh}</style>
      <button id="enable">Enable audio</button><button id="note">Press note</button>
      <input id="pack" type="file" webkitdirectory multiple><output id="status">loading</output>
      <div id="viewport"></div><script type="module">
      import {AgentScape} from '/sdk/engine/src/index.ts';
      import {actorId,createDistrictProject} from '/apps/life/district.js';
      import {mountLifeMusicHall,pianoId} from '/apps/life/domain/music/LifeMusicHall.js';
      const project=createDistrictProject();
      // Independent M3 branch fixture: the room at -7 is cleared for the real piano.
      // The final district supplies the same asset/id in its music hall at -14.
      const installed=project.objects.find(o=>o.id===pianoId);
      if(installed){
        // Start at the actual hall entrance for the integrated district, then navigate.
        project.objects.find(o=>o.id===actorId).transform.position=[installed.transform.position[0],0,.7];
      }else{
        project.objects=project.objects.filter(o=>o.id!=='home_desk');
        project.objects.push({id:pianoId,asset:'builtin://grand_piano',level:'physical',transform:{position:[-7,0,-1.6]}});
      }
      let scene=await AgentScape.open({canvas:'#viewport',project,rendererMode:'webgl2'});
      let music=mountLifeMusicHall(scene,{actorId});
      const status=document.querySelector('#status');
      const run=async(fn)=>{try{await fn();}catch(e){status.textContent='error:'+e.code+':'+e.message;console.error(e);}};
      document.querySelector('#enable').onclick=()=>run(async()=>{window.enabled=await music.enableAudio();status.textContent='enabled';});
      document.querySelector('#note').onclick=()=>run(async()=>{window.job=await music.pressKey(window.midi??60,window.velocity??.7);status.textContent='played';});
      document.querySelector('#pack').onchange=e=>run(async()=>{window.coverage=await music.loadSamplePack(e.target.files);status.textContent='pack';});
      window.testMusic={
        state:()=>music.read(),
        actor:()=>scene.inspectPhysics({id:actorId}),
        physics:()=>scene.inspectPhysics({id:pianoId}),
        directFar:async()=>{try{const job=await scene.waitJob(scene.interact({actor:actorId,action:'invoke',target:pianoId,name:'press_key',source:'project',args:{midi:60,velocity:.7}}).id);return job.status==='succeeded'&&job.result?.verification?.status==='verified';}catch{return false;}},
        invalid:async()=>{try{await music.pressKey(99,.7);return false;}catch(e){return e.code==='MUSIC_NOTE_INVALID';}},
        restore:async()=>{
          const bundle=(await scene.save()).value;
          music.dispose();
          const lease=await scene.enableSpatialAudio(pianoId,{bus:'music'});
          const instrumentCount=lease.audio.instruments.size;
          const voiceCount=lease.audio.voices.size;
          lease.release();
          const emitterCount=lease.audio.emitters.size;
          scene.close();
          const listenerDetached=lease.listener.parent===null;
          scene=await AgentScape.open({canvas:'#viewport',bundle,rendererMode:'webgl2'});
          music=mountLifeMusicHall(scene,{actorId});
          return {instrumentCount,voiceCount,emitterCount,listenerDetached,piano:scene.inspectPhysics({id:pianoId}),state:music.read()};
        },
        close:()=>{music.dispose();scene.close();}
      };
      status.textContent='ready';
      </script>`
  }));
  await page.goto(url+'/__life-music-test.html');
  const status=page.locator('#status');
  await status.waitFor();
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='ready',{},{timeout:30000});
  const physics=await page.evaluate(()=>window.testMusic.physics());
  assert.equal(physics.source,'solver');assert.equal(physics.bodyType,'fixed');assert.equal(physics.colliderCount,2);
  assert.equal((await page.evaluate(()=>window.testMusic.state())).audioMode,'unavailable');
  await page.locator('#enable').click();
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='enabled',{},{timeout:15000});
  assert.equal(await page.evaluate(()=>window.testMusic.directFar()),false);
  assert.equal(await page.evaluate(()=>window.testMusic.invalid()),true);
  assert.equal(await page.evaluate(()=>window.probe.osc),0);
  const before=await page.evaluate(()=>window.testMusic.actor());
  await page.locator('#note').click();
  await page.waitForFunction(()=>/^(played|error:)/.test(document.querySelector('#status').textContent),{},{timeout:30000});
  assert.equal(await status.textContent(),'played', JSON.stringify(await page.evaluate(()=>({actor:window.testMusic.actor(),state:window.testMusic.state(),job:window.job}))));
  const measured=await page.evaluate(()=>({note:window.testMusic.state().lastPress,keys:window.testMusic.state().keys,job:window.job.result.verification,actor:window.testMusic.actor(),osc:window.probe.osc,sample:window.probe.sample,peak:window.probe.peak}));
  assert.equal(measured.job.status,'verified');
  assert.equal(measured.note.midi,60);assert.equal(measured.note.source,'music_hall_piano');
  assert.equal(measured.note.timbre,'synthetic');assert.ok(measured.note.travel>=.006);assert.equal(measured.note.released,true);
  assert.ok(measured.keys.every(k=>k.travel<1e-6));assert.equal(measured.osc,1);assert.equal(measured.sample,0);assert.ok(measured.peak>.00001);
  assert.ok(Math.abs(measured.actor.position[2]-before.position[2])>.3,'actual locomotion to keyboard');
  let recorded=null;
  if(process.env.AGENTSCAPE_MUSIC_PACK){
    await page.locator('#pack').setInputFiles(process.env.AGENTSCAPE_MUSIC_PACK);
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='pack',{},{timeout:30000});
    const coverage=await page.evaluate(()=>window.coverage);
    assert.ok(coverage.coverage>0);
    // Two isolated notes at different velocities; do not play any known tune.
    await page.evaluate(()=>{window.midi=63;window.velocity=.35;window.probe.peak=0;document.querySelector('#status').textContent='pending';});
    await page.locator('#note').click();
    await page.waitForFunction(()=>/^(played|error:)/.test(document.querySelector('#status').textContent),{},{timeout:30000});
  assert.equal(await status.textContent(),'played', JSON.stringify(await page.evaluate(()=>({actor:window.testMusic.actor(),state:window.testMusic.state(),job:window.job}))));
    recorded=await page.evaluate(()=>({coverage:window.coverage,note:window.testMusic.state().lastPress,sample:window.probe.sample,peak:window.probe.peak}));
    assert.equal(recorded.note.timbre,'sample-pack');assert.equal(recorded.sample,1);assert.ok(recorded.peak>.00001);
  }
  await page.waitForTimeout(650);
  const restored=await page.evaluate(()=>window.testMusic.restore());
  assert.equal(restored.instrumentCount,0);assert.equal(restored.emitterCount,0);assert.equal(restored.voiceCount,0);assert.equal(restored.listenerDetached,true);
  assert.equal(restored.piano.bodyType,'fixed');assert.equal(restored.state.revision,0);assert.equal(restored.state.audioMode,'unavailable');
  await page.evaluate(()=>window.testMusic.close());
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({physics,synthetic:measured,recorded,restored},null,2));
}finally{
  await browser?.close();
  await server.close();
}
