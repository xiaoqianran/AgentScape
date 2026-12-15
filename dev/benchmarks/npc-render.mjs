import { chromium } from 'playwright';
import { createServer } from 'vite';
import { existsSync } from 'node:fs';

const server = await createServer({ configFile: false, server: { watch: null, hmr: false, host: '127.0.0.1', port: 0 },
  optimizeDeps: { include: ['three', 'zod/v4', '@dimforge/rapier3d-compat'] } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ||
    (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
    args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  page.on('pageerror', error => console.error(error.message));
  page.on('console', msg => { if (['error','log'].includes(msg.type())) console.error(msg.text()); });
  await page.route('**/favicon.ico', route => route.fulfill({ status: 204 }));
  await page.goto(server.resolvedUrls.local[0] + 'package.json');
  console.log(await page.evaluate(async optimized => {
    const { createSession } = await import('/application/createSession.js');
    const { createBlankWorld } = await import('/modules/world/content/blankWorld.js');
    const THREE = await import('/node_modules/three/build/three.module.js');
    const renderer = new THREE.WebGLRenderer();
    renderer.setSize(640, 640);
    const camera = new THREE.PerspectiveCamera(50, 1, .1, 100);
    camera.position.set(0, 23, 12);
    camera.lookAt(0, 0, 0);
    const sessions = [], sim = [], draw = [], total = [];
    const gl = renderer.getContext(), pixel = new Uint8Array(4);
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    let triangles = 0, decisions = 0;
    try {
      for (let i = 0; i < 4; i++) {
        const session = createSession(null, { environmentFactory: createBlankWorld,
          partition: { crowd: optimized ? { distance: 24 } : null, radius: 10, focusId: 'npc_27' } });
        sessions.push(session);
        const { world } = session;
        await world.init();
        world.scene.add(new THREE.HemisphereLight(0xffffff, 0x999999, 2));
        await world.sceneGraph.batch(async () => {
          for (let j = 0; j < 64; j++) {
            await world.spawn('agent', { id: 'npc_' + j,
              position: [(j%8)*2-7, 0, Math.floor(j/8)*2-7] });
          }
        });
        console.log('Loaded world ' + (i+1));
        for (let j = 0; j < 64; j++) {
          const id = 'npc_' + j;
          world.npcs.command({ operation: 'set', actorId: id, config: {
            intervalTicks: 6, goal: { kind: 'watch', targetId: 'npc_' + (j ^ 1) } } });
        }
        const run = world.npcs.scheduler.run.bind(world.npcs.scheduler);
        world.npcs.scheduler.run = (...args) => {
          const n = run(...args);
          decisions += n;
          return n;
        };
      }
      renderer.setScissorTest(true);
      for (let frame = 0; frame < 70; frame++) {
        if (frame % 10 === 0) console.log('Frame ' + frame);
        await new Promise(requestAnimationFrame);
        const start = performance.now();
        for (const { scene } of sessions) scene.step();
        const split = performance.now();
        triangles = 0;
        sessions.forEach(({ world }, i) => {
          const x = i%2*320, y = Math.floor(i/2)*320;
          renderer.setViewport(x,y,320,320);
          renderer.setScissor(x,y,320,320);
          const draw = () => renderer.render(world.scene, camera);
          if (world.crowd) world.crowd.render(world.scene, camera, draw);
          else draw();
          triangles += renderer.info.render.triangles;
        });
        gl.readPixels(160,160,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        if (frame >= 10) {
          const end = performance.now();
          sim.push(split-start); draw.push(end-split); total.push(end-start);
        }
      }
      if (!triangles || !decisions || gl.getError() !== gl.NO_ERROR ||
          sessions.some(({world}) => world.npcs.configured.size !== 64 || world.simulation.tick !== 70 ||
            [...world.npcs.configured.values()].some(record => record.npc.outcome === 'error')))
        throw new Error('Invalid NPC or rendering sample');
      const stats = values => {
        values.sort((a,b) => a-b);
        return { medianMs: values[29], p95Ms: values[56] };
      };
      return { optimized, renderer: debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL), worlds: 4, npcs: 256,
        decisions, triangles, simulation: stats(sim), renderAndReadback: stats(draw), combined: stats(total) };
    } finally {
      for (const { scene, world } of sessions) { scene.close(); world.dispose(); }
      renderer.dispose();
    }
  }, !process.argv.includes('--baseline')));
} finally {
  await browser?.close();
  await server.close();
}
