import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, createServer, preview } from 'vite';
import { expect, test } from 'vitest';

const configFile = 'apps/spline-home/vite.config.js';

test('isolated homepage supports its documented Vite dev, build and preview entrypoints', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agentscape-spline-vite-'));
  let dev, production;
  try {
    dev = await createServer({
      configFile,
      cacheDir: join(dir, 'cache'),
      optimizeDeps: { noDiscovery: true },
      server: { middlewareMode: true, hmr: false }
    });
    const html = await dev.transformIndexHtml('/', '<script type="module" src="/apps/spline-home/src/main.jsx"></script>');
    expect(html).toContain('src="/src/main.jsx"');
    expect(await dev.transformRequest('/src/main.jsx')).not.toBeNull();
    await dev.close();
    dev = undefined;
    await build({ configFile, build: { outDir: join(dir, 'dist'), copyPublicDir: false } });
    production = await preview({
      configFile,
      build: { outDir: join(dir, 'dist') },
      preview: { host: '127.0.0.1', port: 0 }
    });
    const origin = 'http://127.0.0.1:' + production.httpServer.address().port;
    const response = await fetch(origin + '/apps/spline-home/index.html');
    expect(response.ok).toBe(true);
    const entry = (await response.text()).match(/<script type="module"[^>]*src="([^"]+)"/)?.[1];
    expect(entry).toMatch(/^\/assets\/.+\.js$/);
    expect((await fetch(origin + entry)).ok).toBe(true);
  } finally {
    await dev?.close();
    if (production) {
      const closed = once(production.httpServer, 'close');
      production.httpServer.close();
      production.httpServer.closeAllConnections();
      await closed;
    }
    await rm(dir, { recursive: true, force: true });
  }
}, 60000);
