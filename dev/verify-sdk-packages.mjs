import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { isBuiltin } from 'node:module';
import { init, parse } from 'es-module-lexer';

import { inspectArchive, boundaryFailures } from './sdk-entry-audit.mjs';
await init;

const root = resolve(import.meta.dirname, '..');
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Run through npm run sdk:verify:packages');
const npm = (args, cwd) => execFileSync(process.execPath, [npmCli, ...args], {
  cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit']
});
const packages = [
  { folder: 'sdk/typescript', name: 'agentscape3d' },
  { folder: 'sdk/engine', name: 'agentscape3d-engine' },
  { folder: 'sdk/studio', name: 'agentscape3d-studio' }
];
const checks = {};
const entryBaseline = JSON.parse(readFileSync(join(root,'dev/sdk-entry-baseline.json'),'utf8'));
for (const item of packages) {
  const directory = join(root, item.folder);
  const envelope = JSON.parse(npm(['pack', '--dry-run', '--ignore-scripts', '--json'], directory));
  const pack = envelope[item.name] || (Array.isArray(envelope) ? envelope[0] : null);
  if (!pack || pack.name !== item.name) throw new Error('Invalid npm package for ' + item.name);
  const paths = new Set(pack.files.map(file => file.path));
  const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
  const includes = (file) => paths.has(file);
  if(item.name!=='agentscape3d-studio'){
    if([...paths].some(file=>file.endsWith('.map')))throw new Error(item.name+' ships diagnostic source maps');
    const requiredMaps=item.name==='agentscape3d-engine'
      ? ['core.js.map','BrowserCodeWorker.js.map','StaticTileWorker.js.map','VisualDecodeWorker.js.map'] : ['index.js.map','core.js.map'];
    for(const file of requiredMaps)if(!existsSync(join(directory,'dist',file)))
      throw new Error(item.name+' missing local diagnostic map '+file);
    for(const file of [...paths].filter(path=>/^dist\/[^/]+\.js$/.test(path))){
      if(/^\/\/# sourceMappingURL=.*\.map\s*$/m.test(readFileSync(join(directory,file),'utf8')))
        throw new Error(item.name+' contains an external map URL: '+file);
    }
  }
  const graph = inspectArchive(directory,paths,manifest);
  const failures = boundaryFailures(manifest,graph,entryBaseline[item.name]);
  if (failures.length) throw new Error(item.name+': '+failures.join('; '));
  if (item.name === 'agentscape3d') {
    for (const file of ['dist/index.js', 'dist/index.d.ts', 'dist/core.js', 'dist/core.d.ts']) {
      if (!includes(file)) throw new Error('Core is missing ' + file);
    }
    if (Object.keys(manifest.dependencies || {}).length || manifest.bin) throw new Error('Core must have no dependencies or CLI');
    if ([...paths].some(file => file.startsWith('site/') || file.includes('/runtime/') ||
      /(^|\/)(?:mcp|node|BrowserCodeWorker)\.(?:js|mjs)$/.test(file))) {
      throw new Error('Core archive contains non-core modules');
    }
    if (pack.size > 100_000) throw new Error('Core tarball is unexpectedly large: ' + pack.size);
  } else if (item.name === 'agentscape3d-engine') {
    for (const file of ['dist/index.js', 'dist/node.js', 'dist/mcp.js', 'dist/runtime-host.js', 'dist/runtime-host.d.ts', 'dist/runtime/package.json', 'cli.mjs', 'client.mjs', 'client.d.mts', 'remote.mjs']) {
      if (!includes(file)) throw new Error('Engine is missing ' + file);
    }
    const dependencies = { ...manifest.dependencies, ...manifest.peerDependencies };
    for (const file of [...paths].filter(path => /^dist\/[^/]+\.js$/.test(path))) {
      for (const { n:id } of parse(readFileSync(join(directory, file), 'utf8'))[0]) {
        if (!id || id.startsWith('.') || id.startsWith('/') || isBuiltin(id)) continue;
        const pkg = id.split('/').slice(0, id.startsWith('@') ? 2 : 1).join('/');
        if (!Object.hasOwn(dependencies, pkg)) throw new Error(file + ' imports undeclared dependency ' + pkg);
      }
    }
    for (const file of ['starter/index.html','starter/main.js','dist/runtime/public/assets/agent-robot.glb','dist/runtime/public/assets/cabinet.glb']) {
      if (!includes(file)) throw new Error('Engine starter is missing ' + file);
    }
    if ([...paths].some(file => file.startsWith('site/'))) throw new Error('Engine must not bundle Studio site');
    for (const file of ['index.js','pages.js']) {
      if (!includes('dist/runtime/application/native-scene/library-cache/'+file))
        throw new Error('Engine is missing shared project library '+file);
    }
    if ([...paths].some(file=>file.endsWith('/tasks.jsonl'))) throw new Error('Engine must not ship internal planning ledgers');
  } else {
    for (const file of ['site/index.html', 'site/studio/index.html', 'site/code-projects/catalog.json', 'cli.mjs']) {
      if (!includes(file)) throw new Error('Studio is missing ' + file);
    }
    if (Object.keys(manifest.dependencies || {}).length || [...paths].some(file => file.startsWith('dist/runtime/'))) {
      throw new Error('Studio must not depend on the Engine or bundle runtime sources');
    }
  }
  checks[item.name] = { files: paths.size, bytes: pack.size, unpackedBytes: pack.unpackedSize };
}

const temporary = mkdtempSync(join(tmpdir(), 'agentscape-core-pack-'));
try {
  const coreFolder = join(root, 'sdk/typescript');
  const packOutput = JSON.parse(npm([
    'pack', '--json', '--ignore-scripts', '--pack-destination', temporary
  ], coreFolder));
  const packed = packOutput.agentscape3d || (Array.isArray(packOutput) ? packOutput[0] : null);
  if (!packed?.filename) throw new Error('Core npm pack has no filename');
  const consumer = join(temporary, 'consumer');
  mkdirSync(consumer);
  writeFileSync(join(consumer, 'package.json'), JSON.stringify({ private: true, name: 'agentscape-core-test', type: 'module' }));
  npm([
    'install', '--offline', '--legacy-peer-deps', '--ignore-scripts',
    '--no-audit', '--no-fund', join(temporary, packed.filename)
  ], consumer);
  writeFileSync(join(consumer, 'smoke.mjs'), [
    "import assert from 'node:assert/strict';",
    "import { attach, AgentScape } from 'agentscape3d';",
    "const scene = { isObject3D: true, isScene: true, parent: null };",
    "const node = { isObject3D: true, uuid: 'node-1', name: 'door', parent: scene, rotation: { y: 0 } };",
    "const world = attach(scene);",
    "assert.equal(AgentScape.attach, attach);",
    "world.register(node, { id: 'door', type: 'anything', actions: { open: () => { node.rotation.y = 1; } } });",
    "await world.invoke('door','open');",
    "assert.equal(node.rotation.y, 1);",
    "assert.equal(world.inspect('door').type, 'anything');",
    "world.dispose();",
    "console.log('Isolated npm core consumer passed');"
  ].join('\n'));
  execFileSync(process.execPath, ['smoke.mjs'], { cwd: consumer, stdio: 'inherit' });
  // Type-check the public exports of the actual packed files, outside the monorepo.
  const enginePack = JSON.parse(npm(['pack', '--json', '--ignore-scripts', '--pack-destination', temporary], join(root, 'sdk/engine')));
  const engineArchive = enginePack['agentscape3d-engine'] || enginePack[0];
  const engineDir = join(consumer, 'node_modules/agentscape3d-engine');
  mkdirSync(engineDir);
  execFileSync('tar', ['-xf', join(temporary, engineArchive.filename), '--strip-components=1', '-C', engineDir]);
  writeFileSync(join(consumer, 'consumer.mts'), readFileSync(join(root, 'tests/fixtures/sdk-consumer.mts')));
  writeFileSync(join(consumer, 'tsconfig.json'), JSON.stringify({compilerOptions:{
    strict:true, noEmit:true, module:'NodeNext', target:'ES2022', types:[]
  }, files:['consumer.mts']}));
  execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', consumer], {stdio:'inherit'});
} finally {
  if (dirname(temporary) !== resolve(tmpdir()) || !basename(temporary).startsWith('agentscape-core-pack-')) {
    throw new Error('Unsafe temp cleanup path');
  }
  rmSync(temporary, { recursive: true, force: true });
}
console.log('SDK package boundaries verified:', JSON.stringify(checks));
