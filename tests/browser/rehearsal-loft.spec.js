import { expect, test } from '@playwright/test';

const modes=[{label:'Open Grand model',pack:null},
  ...(process.env.AGENTSCAPE_MUSIC_PACK?[{label:'recorded sample pack',pack:process.env.AGENTSCAPE_MUSIC_PACK}]:[])];
for (const {label,pack} of modes) test('the loft goes upstairs, sits and plays a black key · '+label,async({page})=>{
  const errors=[];
  await page.addInitScript(()=>{
    const counts=window.loftAudioProbe={panners:0,buffers:[],oscillators:0,physicalPeak:0};
    const Worklet=window.AudioWorkletNode;
    window.AudioWorkletNode=class extends Worklet{
      constructor(ctx,name,...rest){super(ctx,name,...rest);
        if(name==='agentscape-lune-physical')this.port.addEventListener('message',e=>{if(e.data?.kind==='signal')counts.physicalPeak=e.data.peak;});
      }
    };
    const createPanner=AudioContext.prototype.createPanner;
    AudioContext.prototype.createPanner=function(...args){counts.panners++;return createPanner.apply(this,args);};
    const bufferStart=AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start=function(...args){counts.buffers.push(this.buffer?.length??0);return bufferStart.apply(this,args);};
    const oscStart=OscillatorNode.prototype.start;
    OscillatorNode.prototype.start=function(...args){counts.oscillators++;return oscStart.apply(this,args);};
  });
  page.on('pageerror',error=>errors.push(error.message));
  const status=page.getByRole('status');
  const state=()=>page.evaluate(()=>window.rehearsalLoft.read());
  await page.goto('/examples/rehearsal-loft/');
  await expect(status).toHaveAttribute('data-state','ready');
  await expect(page.getByRole('button',{name:'弹 F♯4'})).toBeEnabled();
  await page.getByRole('button',{name:'弹 F♯4'}).click();
  await expect(status).toContainText('请先坐稳');
  expect((await state()).piano.revision).toBe(0);
  await page.getByRole('button',{name:'坐琴凳'}).click();
  await expect(status).toContainText('请先真实走上二楼');
  await page.getByRole('button',{name:'启用声音'}).click();
  await expect(page.locator('#sound')).toContainText('Open Grand');
  if (pack) {
    await page.locator('#pack').setInputFiles(pack);
    await expect(page.locator('#sound')).toContainText('已加载本地音色包');
  }
  await page.getByRole('button',{name:'完整跑一遍'}).click();
  await expect(status).toHaveAttribute('data-state',/^(done|error)$/,{timeout:45000});
  expect(await status.textContent(),JSON.stringify((await state()).failure)).toBe('完成：登楼、坐稳、演奏 F♯4。');
  const done=await state();
  expect(done.upstairs).toMatchObject({navigationSource:'physics-colliders'});
  expect(done.upstairs.start[1]).toBeLessThan(.10);
  expect(done.upstairs.end[1]).toBeGreaterThan(1.8);
  expect(done.upstairs.intermediateHeights).toBeGreaterThanOrEqual(4);
  expect(done.posture).toMatchObject({posture:'seated',seatId:'piano_bench',evidence:{
    seatHit:{id:'piano_bench'},supported:true,legsBent:true
  }});
  expect(done.seatVerified).toBe(true);
  expect(done.pressVerified).toBe(true);
  expect(done.handEvidence).toMatchObject({reached:true,kind:'skeletal-visual',physicsContact:false});
  expect(done.handEvidence.error).toBeLessThanOrEqual(.025);
  expect(done.audioState).toBe('running');
  const blackKey=done.piano.keys.find(key=>key.midi===66);
  expect(blackKey.black).toBe(true);
  expect(blackKey.travel).toBeLessThan(.0001);
  expect(done.piano.lastPress).toMatchObject({midi:66,source:'piano',released:true,physicsVerified:false});
  expect(done.piano.lastPress.travel).toBeGreaterThanOrEqual(.006);
  expect(Number.isFinite(done.piano.lastPress.startedAt)).toBe(true);
  if (pack) expect(done.piano.lastPress.timbre).toBe('sample-pack');
  else expect(done.piano.lastPress.timbre).toBe('open-grand');
  const audio=await page.evaluate(()=>window.loftAudioProbe);
  expect(audio.panners).toBeGreaterThan(0);
  if (pack) expect(audio.buffers.some(frames=>frames>1000)).toBe(true);
  else {expect(audio.oscillators).toBe(0);expect(audio.physicalPeak).toBeGreaterThan(0);}
  await page.getByRole('button',{name:'起身'}).click();
  await expect(status).toContainText('已起身');
  expect((await state()).standVerified).toBe(true);
  await page.getByRole('button',{name:'弹 F♯4'}).click();
  await expect(status).toContainText('请先坐稳');
  expect((await state()).piano.revision).toBe(done.piano.revision);
  expect(errors).toEqual([]);
});
