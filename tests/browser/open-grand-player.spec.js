import {test,expect} from '@playwright/test';
import {writeMidi} from 'midi-file';

// An original, deliberately unmusical diagnostic chord, not a bundled performance.
const diagnostic=Buffer.from(writeMidi({header:{format:0,numTracks:1,ticksPerBeat:100},tracks:[[
  {deltaTime:0,type:'noteOn',channel:0,noteNumber:21,velocity:75},
  {deltaTime:0,type:'noteOn',channel:0,noteNumber:73,velocity:92},
  {deltaTime:100,type:'controller',channel:0,controllerType:64,value:127},
  {deltaTime:100,type:'noteOff',channel:0,noteNumber:21,velocity:0},
  {deltaTime:100,type:'noteOff',channel:0,noteNumber:73,velocity:0},
  {deltaTime:150,type:'noteOn',channel:0,noteNumber:108,velocity:60},
  {deltaTime:350,type:'noteOff',channel:0,noteNumber:108,velocity:0},
  {deltaTime:500,type:'controller',channel:0,controllerType:64,value:0},
  {deltaTime:0,type:'endOfTrack'}
]]}));
test('Life imports a local score and starts one verified automatic performance through the real spatial worklet',async({page})=>{
  const errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>requests.push(req.url()));
  await page.goto('/apps/life/');
  const status=page.locator('#status');
  await expect(status).toContainText('欢迎来到',{timeout:90000});
  expect(requests.filter(x=>/lune.*\.(wasm|bin)/i.test(x))).toEqual([]);
  await page.getByRole('button',{name:'音乐厅',exact:true}).click();
  await expect(page.locator('#music-tools')).toBeVisible({timeout:90000});
  await page.locator('#music-audio').click();
  await expect(status).toContainText('Open Grand',{timeout:30000});
  await page.locator('#music-file').setInputFiles({name:'diagnostic.mid',mimeType:'audio/midi',buffer:diagnostic});
  await expect(page.locator('#music-file-state')).toContainText('3 个音符',{timeout:45000});
  await expect(page.locator('#music-score svg').first()).toBeVisible();
  await page.locator('#music-play').click();
  await expect(status).toContainText('自动演奏已开始',{timeout:60000});
  await expect(page.locator('#music-time')).toHaveAttribute('data-signal','detected',{timeout:10000});
  await expect(page.locator('#music-time')).toHaveAttribute('data-playing','true');
  const pause=page.locator('#music-pause');await pause.click();
  await expect(page.locator('#music-time')).toHaveAttribute('data-playing','false');
  await page.locator('#music-speed').selectOption('1.5');
  await page.locator('#music-seek').fill('2.3');
  await page.locator('#music-volume').fill('.35');
  await expect(page.locator('#music-time')).toContainText('0:02');
  await page.locator('#music-play').click();await expect(page.locator('#music-time')).toHaveAttribute('data-playing','true');
  await expect(page.locator('#music-time')).toHaveAttribute('data-playing','false',{timeout:20000});
  await page.locator('#music-file').setInputFiles({name:'broken.mid',mimeType:'audio/midi',buffer:Buffer.from([1,2,3])});
  await expect(page.locator('#music-file-state')).toContainText('未导入');
  await expect(page.locator('#music-score svg').first()).toBeVisible();
  expect(errors).toEqual([]);
});
