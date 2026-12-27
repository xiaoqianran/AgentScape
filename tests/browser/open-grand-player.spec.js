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
  {deltaTime:5000,type:'controller',channel:0,controllerType:64,value:0},
  {deltaTime:0,type:'endOfTrack'}
]]}));
test('Life imports a local score and starts one verified automatic performance through the real spatial worklet',async({page})=>{
  const errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>requests.push(req.url()));
  await page.goto('/apps/life/');
  const status=page.locator('#status');
  await expect(status).toContainText('欢迎来到',{timeout:90000});
  expect(requests.filter(x=>/lune.*\.(wasm|bin)/i.test(x))).toEqual([]);
  expect(requests.filter(x=>/\/grand[-.].*bin$/i.test(x))).toEqual([]);
  await page.getByRole('button',{name:'音乐厅',exact:true}).click();
  await expect(page.locator('#music-tools')).toBeVisible({timeout:90000});
  // This browser uses SwiftShader. Auto must choose the coherent inexpensive
  // piano, with no original packed model request or navigation penalty.
  const detail=page.locator('#music-detail');
  await expect(detail).toHaveValue('auto');
  await expect(detail).toHaveAttribute('data-effective','low');
  expect(requests.some(x=>/\/grand[-.].*bin$/i.test(x))).toBe(false);
  await page.locator('#music-audio').click();
  await expect(status).toContainText('Open Grand',{timeout:30000});
  await page.locator('#music-file').setInputFiles({name:'diagnostic.mid',mimeType:'audio/midi',buffer:diagnostic});
  await expect(page.locator('#music-file-state')).toContainText('3 个音符',{timeout:45000});
  await expect(page.locator('#music-score svg').first()).toBeVisible();
  const score=page.locator('#music-score-panel'), scoreToggle=page.locator('#music-score-toggle');
  await expect(score).toHaveAttribute('open','');
  // A visible (but collapsed to a thin strip) SVG is not a readable score.
  const paper=page.locator('.piano-score-view [role=region]');
  await expect.poll(async()=>{
    const panelBox=await score.boundingBox(), paperBox=await paper.boundingBox();
    if(!panelBox||!paperBox||panelBox.width<=0||panelBox.height<=0)return 0;
    return Math.min(paperBox.width/(panelBox.width*.75),paperBox.height/(panelBox.height*.60));
  },{message:'The score fills at least 75% of panel width and 60% of panel height'}).toBeGreaterThanOrEqual(1);
  await scoreToggle.focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#music-score svg').first()).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(page.locator('#music-score svg').first()).toBeVisible();
  await page.locator('#music-score [tabindex="0"]').first().focus();
  await page.keyboard.press('Escape');
  await expect(scoreToggle).toBeFocused();
  await expect(page.locator('#music-score svg').first()).toBeHidden();
  await scoreToggle.click();
  await page.locator('#music-play').click();
  await expect(status).toContainText('自动演奏已开始',{timeout:60000});
  await expect(page.locator('#music-time')).toHaveAttribute('data-signal','detected',{timeout:10000});
  await expect(page.locator('#music-time')).toHaveAttribute('data-playing','true');
  await expect(page.locator('#music-play')).toBeHidden();
  const pause=page.locator('#music-pause');await pause.click();
  await expect(page.locator('#music-time')).toHaveAttribute('data-playing','false');
  await expect(pause).toBeHidden();
  await expect(page.locator('#music-play')).toBeEnabled();
  // Resume the same resonant state before testing an explicit tempo/seek reset.
  const pausedAt=Number(await page.locator('#music-seek').inputValue());
  await page.locator('#music-play').click();
  await expect(page.locator('#music-time')).toHaveAttribute('data-playing','true');
  await expect.poll(async()=>Number(await page.locator('#music-seek').inputValue())).toBeGreaterThan(pausedAt+.10);
  await page.locator('#music-pause').click();
  await expect(page.locator('#music-time')).toHaveAttribute('data-playing','false');
  const resumedAt=Number(await page.locator('#music-seek').inputValue());
  expect(resumedAt).toBeGreaterThan(pausedAt);expect(resumedAt).toBeLessThan(Number(await page.locator('#music-seek').getAttribute('max')));
  await page.locator('#music-speed').selectOption('1.5');
  await page.locator('#music-seek').fill('2.3');
  await page.locator('#music-volume').fill('.35');
  await expect(page.locator('#music-time')).toContainText('0:02');
  const end=Number(await page.locator('#music-seek').getAttribute('max'));
  await page.locator('#music-seek').fill(String(end-2.3));
  await page.locator('#music-play').click();await expect(page.locator('#music-time')).toHaveAttribute('data-playing','true');
  await expect(page.locator('#music-time')).toHaveAttribute('data-playing','false',{timeout:20000});
  await page.locator('#music-file').setInputFiles({name:'broken.mid',mimeType:'audio/midi',buffer:Buffer.from([1,2,3])});
  await expect(page.locator('#music-feedback')).toContainText('未完成');
  await expect(page.locator('#music-file-state')).toContainText('3 个音符');
  await expect(page.locator('#music-score svg').first()).toBeVisible();
  const xml='<score-partwise version="3.1"><part-list><score-part id="P"><part-name>Piano</part-name></score-part></part-list><part id="P"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes><note><pitch><step>A</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type><staff>1</staff></note><backup><duration>1</duration></backup><note><pitch><step>D</step><octave>3</octave></pitch><duration>1</duration><voice>2</voice><type>quarter</type><staff>2</staff></note></measure></part></score-partwise>';
  await page.locator('#music-file').setInputFiles({name:'diagnostic.musicxml',mimeType:'application/xml',buffer:Buffer.from(xml)});
  await expect(page.locator('#music-file-state')).toContainText('2 个音符');
  await expect(page.locator('#music-score svg').first()).toBeVisible();
  const downloaded=page.waitForEvent('download');
  await page.locator('#music-export').click();expect((await downloaded).suggestedFilename()).toBe('agentscape-piano.mid');
  await page.route('**/ace-piano/latest.json',route=>route.fulfill({
    json:{title:'ACE diagnostic',midi:diagnostic.toString('base64')}
  }));
  await page.locator('#music-ace').click();
  await expect(page.locator('#music-file-state')).toContainText('ACE diagnostic');
  await expect(page.locator('#music-file-state')).toContainText('3 个音符');
  await expect(page.locator('#music-score svg').first()).toBeVisible();
  expect(errors).toEqual([]);
});
