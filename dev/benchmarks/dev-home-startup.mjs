import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  args: ['--enable-unsafe-swiftshader']
});
let server, cacheDir;
try {
  // Measure an empty optimizer cache without clearing the developer's cache.
  cacheDir = await mkdtemp('node_modules/.vite-startup-');
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400 && response.request().resourceType() === 'script') {
      errors.push(response.status() + ' ' + response.url());
    }
  });
  await page.addInitScript(() => {
    window.addEventListener('agentscape-ready', () => performance.mark('home-ready'), { once: true });
  });

  const start = performance.now();
  server = await createServer({
    configLoader: 'native', cacheDir,
    server: { host: '127.0.0.1', port: 5174, open: false }
  });
  await server.listen();
  console.log({ serverReadyMs: Math.round(performance.now() - start) });
  const url = server.resolvedUrls.local[0];
  for (const run of ['cold', 'warm']) {
    await page.goto(url, { waitUntil: 'commit' });
    await page.getByText('探索世界', { exact: true }).first().click({ timeout: 60000 });
    await page.waitForURL('**/#/worlds');
    const metrics = await page.evaluate(() => ({
      homeReadyMs: Math.round(performance.getEntriesByName('home-ready')[0].startTime),
      clickMs: Math.round(performance.now()),
      slowestResourcesMs: performance.getEntriesByType('resource')
        .sort((a, b) => b.duration - a.duration).slice(0, 4)
        .map(r => [new URL(r.name).pathname, Math.round(r.duration)])
    }));
    await page.locator('#root').getByText('林间工坊').first().waitFor();
    console.log({ run, ...metrics });
  }
  if (process.argv.includes('--studio')) {
    let navigations = 0;
    page.on('framenavigated', frame => {
      if (frame === page.mainFrame()) navigations++;
    });
    await page.goto(url + 'studio/?page=world&renderer=webgl', { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__agentScapeStartup?.some(s => s.stage === 'first-frame'),
      null, { timeout: 60000 });
    console.log({ navigations, firstFrameObservedMs: await page.evaluate(() => Math.round(performance.now())) });
    assert.equal(navigations, 1, 'Studio reloaded during startup');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
}
