/**
 * Run the WebGPU vs WebGL2 comparison in Chromium through Vite.
 *
 * Usage:
 *   node dev/experiments/rendering/002-webgpu-webgl-compare-check.mjs
 *   AGENTSCAPE_WEBGPU_SOFTWARE=1 node dev/experiments/rendering/002-webgpu-webgl-compare-check.mjs
 *
 * Exit codes: 0 all checks pass, 1 comparison/check failure, 2 WebGPU unavailable.
 */
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { existsSync } from 'node:fs';

const parseNumber = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};
const width = parseNumber(process.env.WEBGPU_COMPARE_WIDTH, 640);
const height = parseNumber(process.env.WEBGPU_COMPARE_HEIGHT, 360);
const frames = parseNumber(process.env.WEBGPU_COMPARE_FRAMES, 12);

const server = await createServer({
  configFile: false,
  server: { watch: null, hmr: false, host: '127.0.0.1', port: 0, open: false },
  optimizeDeps: { entries: ['modules/rendering/createRenderer.js'] },
  logLevel: 'error'
});
let browser;
try {
  await server.listen();
  const channel = process.env.AGENTSCAPE_GPU_BROWSER;
  const executablePath = process.env.CHROMIUM_PATH
    || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : chromium.executablePath());
  const args = [
    '--enable-unsafe-webgpu',
    '--enable-features=WebGPUDeveloperFeatures',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling'
  ];
  if (process.env.AGENTSCAPE_WEBGPU_SOFTWARE === '1') {
    args.push('--enable-unsafe-swiftshader', '--use-angle=swiftshader');
  } else if (process.platform === 'win32') {
    args.push('--use-angle=d3d11');
  }
  browser = await chromium.launch({
    headless: process.env.HEADLESS !== '0',
    executablePath,
    ...(channel ? { channel } : {}),
    args
  });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') pageErrors.push(message.text());
  });
  await page.route('**/favicon.ico', (route) => route.fulfill({ status: 204 }));
  await page.goto(server.resolvedUrls.local[0] + 'package.json');
  await page.evaluate(() => {
    document.body.innerHTML = '<div id="viewport" style="display:flex;gap:12px;flex-wrap:wrap"></div>';
  });
  const report = await page.evaluate(async ({ width, height, frames }) => {
    const { runWebGpuWebGlComparison } = await import('/dev/experiments/rendering/002-webgpu-webgl-compare.mjs');
    return runWebGpuWebGlComparison({
      container: document.querySelector('#viewport'),
      width,
      height,
      frames
    });
  }, { width, height, frames });
  report.pageErrors = pageErrors;
  console.log(JSON.stringify(report, null, 2));
  if (!report.checks.webgpuAvailable) process.exitCode = 2;
  else if (Object.values(report.checks).some((value) => value !== true) || pageErrors.length) process.exitCode = 1;
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
