import {expect,test} from '@playwright/test';

const source=(snapshot,id)=>snapshot.visual.regions.visible.find(v=>v.id===id);
const sameGeometry=(a,b)=>expect([...a.geometryIds].sort()).toEqual([...b.geometryIds].sort());
const check=(snapshot,selection)=>{
  expect(snapshot.actorStable).toBe(true);
  expect(snapshot.physical.bridgeSupported).toBe(true);
  expect(snapshot.visual.selection).toEqual(selection);
  expect(snapshot.visual.regions.ready).toBe(true);
  expect(snapshot.visual.regions.pending).toBe(0);
  expect(snapshot.visual.regions.asset.resources).toBe(Object.keys(snapshot.visual.regions.residentSources).length);
  expect(snapshot.visual.forest.covered).toBe(64);
  expect(snapshot.visual.forest.near+snapshot.visual.forest.far).toBe(64);
};

test('ordinary observatory view advances and presents without the fixed clock',async({page})=>{
  const backend=process.env.OBSERVATORY_TEST_BACKEND||'webgl2';
  await page.goto('/examples/mountain-observatory/?backend='+backend);
  await expect(page.getByRole('status')).toHaveAttribute('data-state','ready',{timeout:30000});
  const state=await page.evaluate(()=>({view:window.mountainObservatory.read().live,manual:typeof window.mountainObservatory.stepFixedFrame}));
  expect(state.manual).toBe('undefined');
  expect(state.view.backend).toBe(backend);
  expect(state.view.render.triangles).toBeGreaterThan(0);
  await expect.poll(()=>page.evaluate(()=>window.mountainObservatory.read().live.tick)).toBeGreaterThan(state.view.tick);
  await expect.poll(()=>page.evaluate(()=>window.mountainObservatory.read().live.render.frames)).toBeGreaterThan(state.view.render.frames);
});

test('observatory crosses three regions despite delayed GLB, verifies station interaction, then retires only visual resources',async({page},testInfo)=>{
  test.setTimeout(150000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const backend=process.env.OBSERVATORY_TEST_BACKEND||'webgl2';
  await page.goto('/examples/mountain-observatory/?clock=fixed&backend='+backend);
  const status=page.getByRole('status'),read=()=>page.evaluate(()=>window.mountainObservatory.read());
  await expect(status).toHaveAttribute('data-state','ready',{timeout:30000});
  await page.locator('#speed').selectOption('8');
  const open=(await read()).live;
  expect(open.backend).toBe(backend);
  expect(open.render.triangles).toBeGreaterThan(0);
  const raster=await page.locator('#stage canvas').evaluate(c=>({dpr:devicePixelRatio,pixels:[c.width,c.height],css:[c.clientWidth,c.clientHeight],viewport:[innerWidth,innerHeight]}));
  check(open,['west']);
  const west=source(open,'visual.west.cabinet');
  const crate=source(open,'visual.west.crate');
  expect(west.geometryIds.length).toBeGreaterThan(0);
  expect(crate).toBeTruthy();
  async function run(label){
    await page.getByRole('button',{name:label,exact:true}).click();
    // Use the same bounded 1/60 steps as the live viewer, and let the
    // example draw its real region transitions and settled states.
    await page.waitForFunction(()=>{
      const status=document.getElementById('status').dataset.state;
      if(status==='done'||status==='error')return true;
      window.mountainObservatory.stepFixedFrame();
      return false;
    },null,{polling:16,timeout:85000});
    await expect(status).toHaveAttribute('data-state',/^(done|error)$/,{timeout:85000});
    const state=await read();
    expect(await status.getAttribute('data-state'),JSON.stringify({error:state.lastError,result:state.result?.error})).toBe('done');
    return state;
  }
  // One real outgoing trip exercises both streaming and all round-trip visuals.
  // Remove the route before returning/reopening: a fresh actor also loads a robot.
  let delayed=0,observedDelayMs=0;
  const delayEastRobot=async route=>{
    delayed++;
    // Hold for at least 900 ms and until physical entry is observed.
    // A slow software-rendered CI runner cannot finish the asset too early.
    const started=Date.now();
    await new Promise(resolve=>setTimeout(resolve,900));
    await page.waitForFunction(()=>window.mountainObservatory.read().live?.position?.[0]>12,{},{timeout:30000});
    observedDelayMs=Date.now()-started;
    await route.continue();
  };
  await page.route('**/assets/agent-robot.glb',delayEastRobot);
  const east=await run('前往观测站');
  await page.unroute('**/assets/agent-robot.glb',delayEastRobot);
  expect(delayed).toBeGreaterThan(0);
  expect(observedDelayMs).toBeGreaterThanOrEqual(900);
  const entry=east.result.snapshots.find(x=>x.label==='enter-east');
  expect(entry.position[0]).toBeGreaterThan(12);
  expect(entry.visual.regions.pending).toBeGreaterThan(0);
  expect(entry.visual.forest.covered).toBe(64);
  expect(entry.actorStable&&entry.physical.bridgeSupported).toBe(true);
  expect(east.result.accepted).toBe(true);
  expect(east.result.visited).toEqual(['west','bridge','east']);
  const atBridge=east.result.snapshots.find(s=>s.label==='bridge');
  check(atBridge,['bridge']);
  check(east.result.final,['east']);
  expect(atBridge.render.frames).toBeGreaterThan(open.render.frames);
  expect(east.result.final.render.frames).toBeGreaterThan(atBridge.render.frames);
  expect(east.result.final.render.triangles).toBeGreaterThan(0);
  sameGeometry(west,source(atBridge,'visual.bridge.cabinet'));
  sameGeometry(west,source(east.result.final,'visual.east.cabinet'));
  expect(east.result.final.visual.regions.residentSources).toEqual({cabinet:1,robot:1});
  expect(source(east.result.final,'visual.west.crate')).toBeUndefined();
  expect(east.result.receipt.status).toBe('succeeded');
  expect(east.result.receipt.result.verification.status).toBe('verified');
  expect(east.result.final.physical.record.travel).toBeGreaterThan(.06);
  expect(east.result.final.physical.record.returned).toBe(true);
  const back=await run('返回西区');
  expect(back.result.accepted).toBe(true);
  expect(back.result.visited).toEqual(['east','bridge','west']);
  check(back.result.final,['west']);
  expect(back.result.final.render.frames).toBeGreaterThan(east.result.final.render.frames);
  expect(back.result.final.render.triangles).toBeGreaterThan(0);
  expect(back.result.final.visual.regions.residentSources).toEqual({cabinet:1,cheese:1});
  expect(back.result.final.visual.regions.asset.references).toBe(2);
  expect(source(back.result.final,'visual.east.robot')).toBeUndefined();
  sameGeometry(west,source(back.result.final,'visual.west.cabinet'));
  expect(source(back.result.final,'visual.west.crate').geometryIds).not.toEqual(crate.geometryIds);
  await page.getByLabel('封闭栈桥').check();
  const blocked=await run('前往观测站');
  expect(blocked.result.accepted).toBe(false);
  expect(blocked.result.final.position[0]).toBeLessThan(0);
  expect(blocked.result.nav.status).not.toBe('succeeded');
  expect(blocked.result.final.physical.bridgeRay).toBe('observatory-bridge-barrier');
  expect(blocked.result.receipt).toBeUndefined();
  await page.getByRole('button',{name:'关闭世界',exact:true}).click();
  await expect(status).toHaveAttribute('data-state','done',{timeout:15000});
  const {lastClosed}=await read();
  expect(lastClosed.canvasCount).toBe(0);
  expect(lastClosed.errors).toEqual([]);
  expect(lastClosed.visual.regions.asset).toMatchObject({resources:0,references:0,estimatedResidentBytes:0});
  expect(lastClosed.visual.regions.resident).toBe(0);
  expect(lastClosed.visual.forest.near+lastClosed.visual.forest.far).toBe(0);
  await page.getByRole('button',{name:'重新打开',exact:true}).click();
  await expect(status).toHaveAttribute('data-state','ready',{timeout:30000});
  const reopened=await read();
  expect(reopened.generation).toBe(2);
  check(reopened.live,['west']);
  expect(reopened.live.render.frames).toBeGreaterThan(0);
  expect(reopened.live.render.triangles).toBeGreaterThan(0);
  expect(errors).toEqual([]);
  await testInfo.attach('observatory-evidence.json',{contentType:'application/json',body:JSON.stringify({
    backend,adapter:open.adapter,raster,minimumDelayMs:900,observedDelayMs,delayed,entry,open,east:east.result,back:back.result,blocked:blocked.result,lastClosed,reopened:reopened.live,errors
  },null,2)});
});
