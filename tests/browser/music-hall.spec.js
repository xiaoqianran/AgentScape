import { test, expect } from '@playwright/test';

test('concert hall decodes local tracks and switches music in Chromium', async ({page})=>{
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('/examples/music-hall/');
  await page.getByRole('button',{name:'启用声音'}).click();
  const chord=page.getByRole('button',{name:'钢琴和弦'});
  await expect(chord).toBeEnabled();
  await chord.click();
  await page.getByRole('button',{name:'击鼓'}).click();
  await expect(page.getByRole('status')).toContainText('听到鼓声');
  for(const name of ['平静乐段','明亮乐段','平静乐段','停止配乐']) {
    await page.getByRole('button',{name}).click();
  }
  await page.locator('#sample').setInputFiles('examples/music-hall/key-c4.wav');
  await expect(page.getByRole('status')).toContainText('已载入采样');
  const chordMidi=Buffer.from('4d546864000000060000000100604d54726b0000001400903c640090406430803c000080400000ff2f00','hex');
  await page.locator('#midi').setInputFiles({name:'chord.mid',mimeType:'audio/midi',buffer:chordMidi});
  await expect(page.getByRole('status')).toContainText('2 个音符');
  await page.getByRole('button',{name:'播放 MIDI'}).click();
  await expect(page.getByRole('status')).toHaveText('MIDI 播放完毕');
  await page.getByRole('button',{name:'播放 MIDI'}).click();
  await page.getByRole('button',{name:'停止配乐'}).click();
  await expect(page.getByRole('status')).toHaveText('已停止播放');
  await page.reload();
  await page.getByRole('button',{name:'启用声音'}).click();
  await expect(page.getByRole('status')).toHaveText('已恢复本地钢琴采样');
  expect(errors).toEqual([]);
});


test('concert hall routes a four-track sample pack through real browser Web Audio', async ({page})=>{
  const pack=process.env.AGENTSCAPE_MUSIC_PACK;
  test.skip(!pack,'Set AGENTSCAPE_MUSIC_PACK to a local, licensed test pack directory');
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    const start=AudioBufferSourceNode.prototype.start;
    const samples=new WeakSet();
    window.musicProbe={starts:0,distinct:0};
    AudioBufferSourceNode.prototype.start=function(...args){
      window.musicProbe.starts++;
      if(this.buffer && !samples.has(this.buffer)){
        samples.add(this.buffer);
        window.musicProbe.distinct++;
      }
      return start.apply(this,args);
    };
  });
  await page.goto('/examples/music-hall/');
  await page.getByRole('button',{name:'启用声音'}).click();
  await expect(page.getByRole('button',{name:'四轨试听'})).toBeEnabled();
  await page.locator('#pack').setInputFiles(pack);
  await expect(page.getByRole('status')).toContainText('已载入音色清单');
  await expect(page.locator('#attribution')).toContainText('bitKlavier');
  await page.getByRole('button',{name:'四轨试听'}).click();
  await expect(page.locator('#tracks select')).toHaveCount(4);
  await expect(page.locator('#tracks select').nth(0)).toHaveValue('piano');
  await expect(page.locator('#tracks select').nth(1)).toHaveValue('cello');
  await expect(page.locator('#tracks select').nth(2)).toHaveValue('flute');
  await expect(page.locator('#tracks select').nth(3)).toHaveValue('drums');
  await expect(page.locator('#performance')).toContainText('19 / 19');
  await expect(page.getByRole('status')).toHaveText('MIDI 播放完毕');
  const probe=await page.evaluate(()=>window.musicProbe);
  expect(probe.starts).toBe(19);
  expect(probe.distinct).toBeGreaterThanOrEqual(10);
  await page.getByRole('button',{name:'播放 MIDI'}).click();
  await expect(page.getByRole('status')).toHaveText('正在播放 MIDI');
  await page.getByRole('button',{name:'停止配乐'}).click();
  await expect(page.getByRole('status')).toHaveText('已停止播放');
  expect(errors).toEqual([]);
});
