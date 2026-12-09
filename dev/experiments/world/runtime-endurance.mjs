import { chromium } from 'playwright';
import { createServer } from 'vite';
import { createWriteStream } from 'node:fs';

// Run from the repository root. Emit one JSON record per cycle or minute.
const [mode, amount, outputPath] = process.argv.slice(2);
const count = Number(amount);
if (!['cycles', 'minutes', 'frames', 'postfx'].includes(mode) || !Number.isSafeInteger(count) || count < 1) {
  throw new Error('Usage: node dev/experiments/world/runtime-endurance.mjs cycles 100 | minutes 480 | frames 120 | postfx 24');
}
const server = await createServer({ configFile: false,
  plugins:[{name:'endurance-fixture',configureServer(server){
    server.middlewares.use('/__endurance__', (_req,res)=>{
      res.setHeader('Content-Type','text/html');
      res.end('<!doctype html><main style="width:640px;height:360px"></main>');
    });
  }}],
  optimizeDeps: { entries: ['application/createSession.js', 'modules/world/content/mistwoodSanctuary.js'] },
  server: { host: '127.0.0.1', port: 0, open: false }, logLevel: 'error' });
const output = outputPath ? createWriteStream(outputPath,{flags:'wx'}) : process.stdout;
const report = record => output.write(JSON.stringify(record)+'\n');
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: chromium.executablePath(),
    args: ['--disable-renderer-backgrounding', '--disable-background-timer-throttling'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(new URL('/__endurance__', server.resolvedUrls.local[0]).href,{waitUntil:'commit',timeout:120000});
  await page.waitForSelector('main',{state:'attached'});
  await page.exposeFunction('reportSample', report);
  await page.evaluate(async ({ mode, count }) => {
    if(mode==='postfx'){
      const {measurePostFxCost}=await import('/dev/experiments/world/postfx-cost-browser.mjs');
      for(const [width,height] of [[1920,1080],[3840,2160]]){
        await window.reportSample(await measurePostFxCost({width,height,frames:count}));
      }
      return;
    }
    const { createSession } = await import('/application/createSession.js');
    const { createAssetModule } = await import('/modules/asset/AssetModule.js');
    const { createMistwoodSanctuary } = await import('/modules/world/content/mistwoodSanctuary.js');
    const container = document.querySelector('main');
    const sizes = mode === 'frames' ? [[1920,1080],[3840,2160]] : [[640,360]];
    for (let cycle = 1; cycle <= (mode === 'cycles' ? count : sizes.length); cycle++) {
      const [width,height] = sizes[mode === 'frames' ? cycle-1 : 0];
      Object.assign(container.style,{width:width+'px',height:height+'px'});
      const assets = createAssetModule({ volatile: true, manifestStore: null, libraryStore: null });
      const { world, scene } = createSession(container, { rendererMode: 'webgpu', assetModule: assets, rendererPixelRatioScale:1/devicePixelRatio,
        environmentFactory: () => createMistwoodSanctuary({ chunks: 4, undergrowth: 8 }) });
      const rendering = world.rendering;
      try {
        await world.init();
        if(mode==='cycles'){
          await world.spawn('cabinet',{id:'endurance-cabinet',position:[0,0,0]});
          if(!assets.loader.stats().references)throw new Error('GLB resource was not retained during the cycle');
        }
        const renderer = world.rendering.renderer;
        const info = renderer.backend.device?.adapterInfo;
        if (!renderer.backend.isWebGPUBackend || !info?.vendor || info.isFallbackAdapter ||
            /swiftshader|llvmpipe/i.test(info.description)) throw new Error('Hardware WebGPU required');
        if (cycle === 1) await window.reportSample({ vendor: info.vendor, architecture: info.architecture });
        const frameTimes = [];
        if (mode === 'frames') {
          if (renderer.domElement.width !== width || renderer.domElement.height !== height) throw new Error('Unexpected render resolution');
          rendering.camera.position.set(7,4,10);
          rendering.controls.target.set(0,4,-8);
          rendering.controls.update();
          for(let warmup=0;warmup<20;warmup++){
            rendering.render(performance.now());
            await renderer.backend.device.queue.onSubmittedWorkDone();
          }
        }
        const started = performance.now();
        let frames = 0, nextSample = 60000;
        do {
          const before = performance.now();
          if (mode === 'frames') await new Promise(requestAnimationFrame);
          if (world.simulation.step().skipped) throw new Error('Simulation step skipped');
          world.rendering.render(performance.now());
          await renderer.backend.device.queue.onSubmittedWorkDone();
          frames++;
          if (mode === 'frames') frameTimes.push(performance.now()-before);
          if (performance.now() - started >= nextSample) {
            const diagnostics=rendering.diagnostics();
            if(diagnostics.health!=='ready'||diagnostics.postfxFailure)throw new Error('Renderer unhealthy at frame '+frames);
            await window.reportSample({ frames, elapsedMs: performance.now() - started, assets: assets.loader.stats(),
              trackedBytes:diagnostics.trackedMemory?.totalBytes??null,heapBytes:performance.memory?.usedJSHeapSize??null });
            nextSample += 60000;
          }
          if (mode === 'minutes') await new Promise(resolve => setTimeout(resolve, 16));
        } while ((mode === 'minutes' && performance.now() - started < count * 60000) || (mode === 'frames' && frames < count));
        if (frameTimes.length) {
          const elapsedMs=performance.now()-started;
          frameTimes.sort((a,b)=>a-b);
          await window.reportSample({width,height,frames,elapsedMs,fps:frames*1000/elapsedMs,
            p95FrameMs:frameTimes[Math.ceil(frames*.95)-1],health:rendering.diagnostics().health});
        }
      } finally {
        try { scene.close(); } finally { world.dispose(); }
        await rendering.disposal;
      }
      const stats = assets.loader.stats();
      if (container.querySelector('canvas') || stats.references || stats.resources || world.store.size || world.events.listeners.size) {
        throw new Error('World resources retained at cycle ' + cycle);
      }
      await window.reportSample({ closed: cycle, assets: stats });
    }
  }, { mode, count });
  if (errors.length) throw new Error(errors.join('\n'));
} finally {
  try { await browser?.close(); } finally { await server.close(); }
  if(outputPath)output.end();
}
