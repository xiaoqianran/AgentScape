// Default: offline packed consumer. Matrix runs may fetch exactly one Three.js package.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, cpSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { minVersion, satisfies, valid } from 'semver';
const root = resolve(import.meta.dirname, '..');
const matrix = process.argv[2] !== undefined;
const lane = process.argv[2] ?? 'stable';
if (!['minimum', 'stable', 'latest'].includes(lane)) throw Error('Unknown Three.js lane: ' + lane);
const local = 'http://127.0.0.1:9', registry = 'https://registry.npmjs.org';
const tmp = mkdtempSync(join(tmpdir(), 'agentscape-extension-test-'));
const npm = (args, cwd, source = local) => execFileSync(process.execPath, [process.env.npm_execpath, '--no-update-notifier', '--registry=' + source, ...args], {
  cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']
});
const json = path => JSON.parse(readFileSync(path, 'utf8'));
try {
  const core = join(root, 'sdk/typescript'), extras = join(root, 'sdk/extras'), fixture = join(root, 'tests/fixtures/third-party-core-plugin');
  const current = json(join(root, 'package-lock.json')).packages['node_modules/three'].version;
  const ranges = [core, extras].map(p => json(join(p, 'package.json')).peerDependencies.three);
  const minimum = minVersion(ranges[0])?.version;
  const version = lane === 'latest' ? JSON.parse(npm(['view', 'three@latest', 'version', '--json', '--prefer-online'], tmp, registry))
    : lane === 'minimum' ? minimum : current;
  assert.equal(valid(version), version, 'Could not resolve an exact Three.js version');
  assert.ok(version);
  const supported = ranges.every(range => satisfies(version, range));
  if (lane !== 'latest') assert(supported, 'Locked/minimum version must satisfy all declared peer ranges');
  assert.equal(json(join(root, 'node_modules/three/package.json')).version, current, 'Run npm ci before checking the matrix');

  execFileSync(process.execPath, [join(root, 'dev/build-sdk.mjs'), '--core'], { stdio: 'inherit' });
  const pack = (cwd, name) => {
    const result = JSON.parse(npm(['pack', '--json', '--silent', '--ignore-scripts', '--pack-destination', tmp,
      ...(name ? [name] : ['--offline'])], cwd, name ? registry : local));
    return Array.isArray(result) ? result[0] : Object.values(result)[0];
  };
  const packed = pack(core);
  assert(packed.size < 100_000, 'Core exceeds 100 KB compressed');
  const three = version === current ? pack(join(root, 'node_modules/three')) : pack(tmp, 'three@' + version);
  assert.equal(three.version, version);
  const files = [packed, pack(fixture), three];
  if (matrix) files.push(pack(extras));
  const consumer = join(tmp, 'consumer');
  mkdirSync(consumer);
  writeFileSync(join(consumer, 'package.json'), '{"name":"clean-core-plugin-consumer","private":true,"type":"module"}');
  // A future upstream revision is a compatibility probe, not a supported peer.
  npm(['install', '--offline', '--cache', join(tmp, 'cache'), ...(supported ? ['--strict-peer-deps'] : ['--legacy-peer-deps']),
    '--ignore-scripts', '--no-audit', '--no-fund', ...files.map(f => join(tmp, f.filename))], consumer);
  const tree = json(join(consumer, 'package-lock.json'));
  assert.deepEqual(Object.keys(tree.packages).sort(), ['', ...files.map(p => 'node_modules/' + p.name).sort()]);
  assert.equal(tree.packages['node_modules/three'].version, version);
  for (const script of matrix ? ['consumer.mjs', 'three-host.mjs'] : ['consumer.mjs']) {
    cpSync(join(fixture, script), join(consumer, script));
    execFileSync(process.execPath, [script], { cwd: consumer, stdio: 'inherit' });
  }
  if (process.argv.includes('--browser')) {
    assert(matrix, 'The packed browser check needs the Extras tarball');
    const {build} = await import('vite'), {chromium} = await import('@playwright/test');
    const entry = join(consumer, 'canvas-browser.js');
    cpSync(join(fixture, 'canvas-browser.js'), entry);
    const built = await build({root:consumer,configFile:false,logLevel:'error',build:{write:false,
      lib:{entry,formats:['iife'],name:'displayAcceptance'}}});
    const chunks = [built].flat().flatMap(o => o.output).filter(o => o.type === 'chunk');
    assert.equal(chunks.length, 1);
    const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined,args:['--enable-unsafe-swiftshader']});
    try {
      const page = await browser.newPage(), unexpected = [];
      for (const event of ['request', 'worker', 'websocket', 'pageerror']) page.on(event, () => unexpected.push(event));
      await page.route('**/*', route => route.abort());
      await page.addScriptTag({content:chunks[0].code});
      const actual = await page.evaluate(() => window.displayAcceptance.exercise());
      assert.deepEqual(actual, {borrowed:true,pixel:[0,255,0,255],restored:true});
      assert.deepEqual(unexpected, []);
      console.log('Packed local canvas -> WebGL green pixel; host restored; zero requests, workers or sockets during exercise.');
    } finally { await browser.close(); }
  }
  console.log(JSON.stringify({ lane, three:version, declaredPeer:supported, coreCompressedBytes:packed.size,
    packages:files.length, ...(matrix && {singleHostInstance:true}) }));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
