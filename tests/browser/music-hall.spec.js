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
