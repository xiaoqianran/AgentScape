import assert from 'node:assert/strict';
import {mkdtemp,open,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {parseArgs} from 'node:util';
import {createAudioDecisionClient} from '../../sdk/extras/audio-decision.js';
import {createAudioPerceptionRoom} from '../../examples/audio-perception/world.js';
import {createFixtureProvider,fixtureClips} from '../../examples/audio-perception/fixture.js';
import {CLIP_IDS,runAudioPerception} from '../../examples/audio-perception/scenarios.js';

const {values:options}=parseArgs({options:{
  provider:{type:'string',default:'fixture'},input:{type:'string'},python:{type:'string'},
  'allow-upload':{type:'boolean'},browser:{type:'boolean'},
}});
if(!['fixture','modal'].includes(options.provider))throw Error('Unknown provider');
if(options.provider==='modal'){
  if(options.browser||!options.input||!options.python||!options['allow-upload'])
    throw Error('Modal requires --input <manifest> --python <path> --allow-upload (no browser mode)');
}else if(options.input||options.python||options['allow-upload'])throw Error('Fixture mode takes no user files');

async function boundedFile(path,maxBytes){
  const file=await open(path,'r');
  try{
    const stat=await file.stat();
    if(!stat.isFile()||stat.size>maxBytes)throw Error('Invalid or oversized approved file');
    const data=Buffer.alloc(maxBytes+1);
    let offset=0;
    while(offset<data.length){
      const {bytesRead}=await file.read(data,offset,data.length-offset,null);
      if(!bytesRead)break;
      offset+=bytesRead;
    }
    if(offset>maxBytes)throw Error('Oversized approved file');
    return data.subarray(0,offset);
  }finally{await file.close();}
}
async function readClips(manifestPath){
  const manifest=await realpath(resolve(manifestPath)),root=dirname(manifest);
  const names=JSON.parse((await boundedFile(manifest,16384)).toString('utf8'));
  if(!names||typeof names!=='object'||Array.isArray(names)||Object.keys(names).length!==CLIP_IDS.length)
    throw Error('Expected exactly six named clips in manifest');
  return Object.fromEntries(await Promise.all(CLIP_IDS.map(async id=>{
    const name=names[id];
    if(typeof name!=='string'||!name.trim()||isAbsolute(name)||name.includes(':'))
      throw Error('Expected a relative local WAV for '+id);
    const path=await realpath(resolve(root,name)),inside=relative(root,path);
    if(!inside||inside==='..'||inside.startsWith('..'+sep)||isAbsolute(inside))
      throw Error('Approved clips must be beside or below the manifest');
    return [id,await boundedFile(path,2_000_000)];
  })));
}

function verify(report){
  assert.equal(report.actionsApplied,0);
  assert.equal(report.hearing.environment.source,'door-speaker');
  assert.equal(report.hearing.media.source,'living-room-tv');
  assert.equal(report.hearing.farEnvironment,null);
  assert.equal(report.hearing.farMedia,null);
  assert.deepEqual(report.rows.map(({id,status})=>[id,status]),
    ['turn','tone','environment','tts-a','tts-b','media'].map(id=>[id,'decision']));
  if(report.mode==='scripted-fixture-not-jev'){
    assert.equal(report.batches.scriptedInitializations,1);
    assert.deepEqual(report.batches.batchSizes,[1,2,2,2]);
    assert.equal(report.rows.find(r=>r.id==='turn').hint,'undecided');
    assert.equal(report.rows.find(r=>r.id==='media').hint,'unknown');
    assert.equal(report.tts.suggestedForHumanReview,'tts-b');
  }else{
    assert(report.rows.every(({model})=>model==='qwen-audio-3.1-jev'));
  }
}
async function browserAcceptance(){
  process.env.VITEST='1'; // no dev gateway or model loading
  const {createServer}=await import('vite');
  const {chromium}=await import('@playwright/test');
  const directory=await mkdtemp(join(tmpdir(),'agentscape-audio-perception-'));
  let server,browser;
  try{
    server=await createServer({cacheDir:directory,server:{host:'127.0.0.1',port:0},logLevel:'error'});
    await server.listen();
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,
      args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/examples/audio-perception/');
    const status=page.locator('#status');
    await page.waitForFunction(()=>['ready','error'].includes(document.querySelector('#status')?.dataset.state),null,{timeout:60000});
    assert.equal(await status.getAttribute('data-state'),'ready',await status.textContent());
    await page.locator('#run').click();
    await page.waitForFunction(()=>['done','error'].includes(document.querySelector('#status')?.dataset.state),null,{timeout:30000});
    assert.equal(await status.getAttribute('data-state'),'done',await status.textContent());
    const report=JSON.parse(await page.locator('#result').textContent());
    verify(report);
    assert.deepEqual(report.mediaAsset,{sampleRate:16000,samples:1600,source:'owned synthetic WAV'});
    assert.deepEqual(errors,[]);
    return {browser:browser.version(),...report};
  }finally{
    await browser?.close();await server?.close();
    await rm(directory,{recursive:true,force:true});
  }
}

async function nodeAcceptance(){
  const live=options.provider==='modal';
  const clips=live?await readClips(options.input):fixtureClips();
  const backend=live?await import('../../services/audio-providers/modal-jev/index.mjs'):null;
  const fixture=live?null:createFixtureProvider(),batchSizes=[];
  const provider=live?backend.createModalJevProvider({python:options.python}):fixture.provider;
  const client=createAudioDecisionClient({provider:{decide(items,context){
    batchSizes.push(items.length);
    return provider.decide(items,context);
  }},batchWindowMs:10,timeoutMs:live?1_900_000:10000,maxPending:16});
  let room;
  try{
    room=await createAudioPerceptionRoom();
    const hearing=room.captureHearing();
    const report={mode:live?'approved-remote-model':'scripted-fixture-not-jev',hearing,
      ...await runAudioPerception({client,clips,hearing}),batches:fixture?.stats()??{batchSizes}};
    verify(report);
    return report;
  }finally{client.close();provider.close?.();room?.close();}
}

console.log(JSON.stringify(await (options.browser?browserAcceptance():nodeAcceptance()),null,2));
