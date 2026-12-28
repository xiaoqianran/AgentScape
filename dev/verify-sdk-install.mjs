import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, dirname, basename } from 'node:path';
import { createHash } from 'node:crypto';

// Run with npm run sdk:verify so npm's own CLI path is explicit, without shell interpolation.
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Run npm run sdk:verify');
const root = resolve(import.meta.dirname, '..');
const temporary = mkdtempSync(join(tmpdir(), 'agentscape-sdk-verify-'));
const npm = (args, cwd) => execFileSync(process.execPath, [npmCli, ...args], { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] });
try {
  execFileSync(process.execPath, ['dev/build-sdk.mjs'], { cwd: root, stdio: 'inherit' });
  // The preceding build is authoritative: do not rebuild each package in prepack.
  // Release-time npm pack outside this verification still runs its normal prepack.
  const packOne = (folder, name) => {
    const output = npm(['pack', '--ignore-scripts', '--json', '--silent', '--pack-destination', temporary], join(root, folder));
    const start = Math.max(output.lastIndexOf('\n{'), output.lastIndexOf('\n['));
    if (start < 0 && !/^[\[{]/.test(output.trim())) throw new Error('SDK package metadata missing: ' + name);
    const envelope = JSON.parse(output.slice(start + 1));
    const record = Array.isArray(envelope) ? envelope[0] : envelope[name];
    if (!record?.filename) throw new Error('SDK package filename missing: ' + name);
    return record;
  };
  const packed = packOne('sdk/typescript', 'agentscape3d');
  const enginePacked = packOne('sdk/engine', 'agentscape3d-engine');
  for (const family of [[], ['rapier'], ['jolt'], ['recast']]) {
    execFileSync(process.execPath, ['sdk/runtime/build.mjs', ...family], { cwd: root, stdio: 'inherit' });
  }
  const runtimePacked = packOne('sdk/runtime', 'agentscape3d-runtime');
  const extrasPacked = packOne('sdk/extras', 'agentscape3d-extras');
  const studioPacked = packOne('sdk/studio', 'agentscape3d-studio');
  const runtimeLeaves=enginePacked.files.map(file=>file.path).filter(path=>path.startsWith('dist/runtime/sdk/extras/')).sort();
  const expectedLeaves=['display.js','lifecycle.js','scope.js'].map(file=>'dist/runtime/sdk/extras/'+file);
  if(JSON.stringify(runtimeLeaves)!==JSON.stringify(expectedLeaves))throw new Error('Engine raw runtime Extras leaf closure mismatch');
  for(const path of ['display.js','power.js','power.d.ts'])if(!extrasPacked.files.some(file=>file.path===path))throw new Error('Extras public entry missing: '+path);
  for(const name of ['index.js','pages.js'])if(!enginePacked.files.some(file=>file.path==='dist/runtime/application/native-scene/library-cache/'+name))
    throw new Error('Engine generated library catalogue missing from npm archive: '+name);
  const sdkManifest = JSON.parse(readFileSync(join(root, 'sdk/typescript/package.json'), 'utf8'));
  if (!sdkManifest.peerDependencies?.three || sdkManifest.dependencies?.three) throw new Error('Three.js must be a host-provided SDK peer dependency');
  const consumer = join(temporary, 'consumer'); mkdirSync(consumer);
  writeFileSync(join(consumer, 'package.json'), JSON.stringify({ name: 'agentscape-clean-consumer', private: true, type: 'module' }));
  const installation = npm(['install', '--ignore-scripts', '--no-audit', '--no-fund',
    'vite@' + JSON.parse(readFileSync(join(root, 'node_modules/vite/package.json'))).version, 'meshline@3.3.1', ...[packed,enginePacked,studioPacked,extrasPacked,runtimePacked].map(item => join(temporary,item.filename))], consumer);
  // Test the shipped raw Node graph without the separately installed Extras npm package.
  // Relocate only our temporary consumer's Extras directory and always put it back.
  const engineRoot=join(consumer,'node_modules/agentscape3d-engine');
  const extrasRoot=join(consumer,'node_modules/agentscape3d-extras');
  const parkedExtras=join(temporary,'parked-extras');
  const leaf=join(engineRoot,'dist/runtime/sdk/extras/display.js');
  if(!readFileSync(leaf).equals(readFileSync(join(root,'sdk/extras/display.js'))))
    throw new Error('Engine display source differs from canonical Extras display');
  const engineManifest=JSON.parse(readFileSync(join(engineRoot,'package.json'),'utf8'));
  for(const key of ['dependencies','peerDependencies','optionalDependencies'])
    if(Object.hasOwn(engineManifest[key]??{},'agentscape3d-extras'))throw new Error('Engine must not depend on Extras npm');
  writeFileSync(join(consumer,'engine-display-leaf.mjs'),`
import assert from 'node:assert/strict';
import { startServer } from 'agentscape3d-engine/mcp';
import { createSceneDisplays } from './node_modules/agentscape3d-engine/dist/runtime/application/scene/SceneDisplays.js';
import { createDisplay } from './node_modules/agentscape3d-engine/dist/runtime/sdk/extras/display.js';
assert.equal(typeof startServer,'function');
assert.equal(typeof createSceneDisplays,'function');
assert.equal(typeof createDisplay,'function');
assert.throws(()=>import.meta.resolve('agentscape3d-extras/display'),error=>error.code==='ERR_MODULE_NOT_FOUND');
console.log('Installed Engine raw MCP/display graph works without Extras npm');
`);
  renameSync(extrasRoot,parkedExtras);
  try { execFileSync(process.execPath,['engine-display-leaf.mjs'],{cwd:consumer,stdio:'inherit'}); }
  finally { renameSync(parkedExtras,extrasRoot); }
  // Archives use the same block store across both installed packages, including in strict TS.
  writeFileSync(join(consumer, 'storage-types.mts'), `
import type { SceneHandle, WorldStorage as EngineStorage } from 'agentscape3d-engine';
import { createHeadlessWorld } from 'agentscape3d-runtime';
import { WorldStorage, MemoryWorldBlocks, exportWorld } from 'agentscape3d-runtime/storage';
declare const scene: SceneHandle, engineStorage: EngineStorage, archive: AsyncIterable<Uint8Array>;
void scene.importWorld(new WorldStorage(new MemoryWorldBlocks()), archive);
void exportWorld(createHeadlessWorld(), engineStorage);
async function checkPublicCapabilities(scene: SceneHandle) {
  const status=(await scene.commerce({operation:'status'})).value;
  if(status.configured) { const quantity:number=status.inventory[0].available; void quantity; }
  await scene.commerce({operation:'claim',orderId:'order',actorId:'resident'},{requestId:'test'});
  // @ts-expect-error writes require replay identity
  await scene.commerce({operation:'claim',orderId:'order',actorId:'resident'});
  const thermal=(await scene.thermalExperiment({operation:'list'})).value;
  const temp:number=thermal[0].temperatureK;void temp;
}
void checkPublicCapabilities;
`);
  execFileSync(process.execPath, [join(root,'node_modules/typescript/bin/tsc'), '--strict', '--skipLibCheck',
    '--noEmit', '--target', 'ES2022', '--module', 'NodeNext', 'storage-types.mts'], {cwd:consumer,stdio:'inherit'});
  // Reuse this same physical npm consumer for two independently authored worlds.
  const author=join(consumer,'world-author');mkdirSync(author);
  for(const name of ['author.mjs','contract-types.mts'])
    writeFileSync(join(author,name),readFileSync(join(root,'examples/world-author',name)));
  execFileSync(process.execPath,[join(root,'node_modules/typescript/bin/tsc'),'--strict','--skipLibCheck','--noEmit',
    '--target','ES2022','--module','NodeNext','contract-types.mts'],{cwd:author,stdio:'inherit'});
  execFileSync(process.execPath,['author.mjs'],{cwd:author,stdio:'inherit'});
  const powered=join(consumer,'powered-loads');mkdirSync(powered);
  for(const name of ['author.mjs','contract-types.mts'])
    writeFileSync(join(powered,name),readFileSync(join(root,'examples/powered-loads',name)));
  execFileSync(process.execPath,[join(root,'node_modules/typescript/bin/tsc'),'--strict','--skipLibCheck','--noEmit',
    '--target','ES2022','--module','NodeNext','contract-types.mts'],{cwd:powered,stdio:'inherit'});
  execFileSync(process.execPath,['author.mjs'],{cwd:powered,stdio:'inherit'});
  const acoustics=join(consumer,'surface-acoustics');mkdirSync(acoustics);
  for(const name of ['author.mjs','proof.mjs','contract-types.mts'])
    writeFileSync(join(acoustics,name),readFileSync(join(root,'examples/surface-acoustics',name)));
  execFileSync(process.execPath,[join(root,'node_modules/typescript/bin/tsc'),'--strict','--skipLibCheck','--noEmit',
    '--target','ES2022','--module','NodeNext','contract-types.mts'],{cwd:acoustics,stdio:'inherit'});
  execFileSync(process.execPath,['author.mjs'],{cwd:acoustics,stdio:'inherit'});
  const planters=join(consumer,'planter-ecology');mkdirSync(planters);
  for(const name of ['author.mjs','proof.mjs','contract-types.mts'])
    writeFileSync(join(planters,name),readFileSync(join(root,'examples/planter-ecology',name)));
  execFileSync(process.execPath,[join(root,'node_modules/typescript/bin/tsc'),'--strict','--skipLibCheck','--noEmit',
    '--target','ES2022','--module','NodeNext','contract-types.mts'],{cwd:planters,stdio:'inherit'});
  execFileSync(process.execPath,['author.mjs'],{cwd:planters,stdio:'inherit'});
  const carrier=join(consumer,'native-carrier');mkdirSync(carrier);
  for(const name of ['author.mjs','worlds.mjs','contract-types.mts'])
    writeFileSync(join(carrier,name),readFileSync(join(root,'examples/native-carrier',name)));
  execFileSync(process.execPath,[join(root,'node_modules/typescript/bin/tsc'),'--strict','--skipLibCheck','--noEmit',
    '--target','ES2022','--module','NodeNext','contract-types.mts'],{cwd:carrier,stdio:'inherit'});
  execFileSync(process.execPath,['author.mjs'],{cwd:carrier,stdio:'inherit'});
  const science=join(consumer,'science-stations');mkdirSync(science);
  for(const name of ['author.mjs','proof.mjs'])
    writeFileSync(join(science,name),readFileSync(join(root,'examples/science-stations',name)));
  execFileSync(process.execPath,['author.mjs'],{cwd:science,stdio:'inherit'});
  // Build the real emitted starter as a third-party Vite app (no repository module resolution).
  const starter = join(consumer, 'first-world');
  execFileSync(process.execPath, [join(consumer,'node_modules/agentscape3d-engine/cli.mjs'),'starter',starter]);
  execFileSync(process.execPath, [join(consumer,'node_modules/vite/bin/vite.js'),'build','--base','/first-world/'], {cwd:starter, stdio:'inherit'});
  writeFileSync(join(consumer,'extras.mjs'), `
import assert from 'node:assert/strict';
import * as T from 'three';
import { listProjectLibraries, openCodeProject } from 'agentscape3d-engine';
import { createTrail } from 'agentscape3d-extras/trail';
import { createParticleLayer } from 'agentscape3d-extras/particles';
import { createSpatialIndex } from 'agentscape3d-extras/spatial';
import { createScope } from 'agentscape3d-extras/scope';
import { createDisplay, textureSource, screenPoint } from 'agentscape3d-extras/display';
const mesh=new T.Mesh(new T.PlaneGeometry(),new T.MeshBasicMaterial()),original=mesh.material;
const texture=new T.Texture(),display=createDisplay(mesh);
await display.connect(textureSource(texture));
assert.equal(mesh.material.map,texture);
assert.deepEqual(screenPoint({x:.5,y:.5},640,480),{x:320,y:240});
display.dispose();
assert.equal(mesh.material,original);
texture.dispose(); mesh.geometry.dispose(); original.dispose();
const scope=createScope(),target=new T.Mesh(new T.BoxGeometry());
const trail=scope.own(createTrail({target}));
assert.ok(trail.object.geometry instanceof T.BufferGeometry);
assert.ok(scope.own(createParticleLayer()).object instanceof T.Object3D);
assert.ok(scope.own(createSpatialIndex([target])).intersect(new T.Raycaster(new T.Vector3(0,0,2))).length);
scope.dispose();
assert.ok(listProjectLibraries().some(item=>item.specifier==='agentscape3d-extras/trail'));
const session=await openCodeProject({authorized:true,autoStart:false,project:{
  schema:'agentscape.code-project',schemaVersion:1,id:'extra',name:'extra',
  source:"import {createTrail} from 'agentscape3d-extras/trail'; export function createProject({THREE,onDispose}){const scene=new THREE.Scene();scene.add(onDispose(createTrail({target:scene})).object);return {scene,camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}}}}"
}});
try { assert.ok((await session.save()).value.files['agentscape-libs/meshline.js']); }
finally { session.close(); }
console.log('Installed extras and SDK offline catalogue passed');
`);
  execFileSync(process.execPath,['extras.mjs'],{cwd:consumer,stdio:'inherit'});
  for (const path of ['site/index.html', 'site/studio/index.html', 'site/apps/life/index.html']) {
    if (!studioPacked.files.some(file => file.path === path)) throw new Error(`npm archive is missing the packaged website entry: ${path}`);
  }
  writeFileSync(join(consumer, 'web.mjs'), `
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
const server=spawn(process.execPath,['node_modules/agentscape3d-studio/cli.mjs','web','--port','0'],{stdio:['ignore','pipe','inherit']});
let output='';
try {
 const address=await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(new Error('Web CLI did not start')),10000);
  server.stdout.on('data',chunk=>{
   output+=chunk;
   const match=output.match(/127[.]0[.]0[.]1:(\\d+)/);
   if(match){clearTimeout(timer);resolve('http://127.0.0.1:'+match[1]);}
  });
  server.once('exit',code=>{clearTimeout(timer);reject(new Error('Web CLI exited early: '+code+' '+output));});
 });
 const home=await fetch(address+'/');
 assert.equal(home.status,200);
 const homeHtml=await home.text();
 assert.ok(homeHtml.includes('<title>AgentScape · 世界创作工作空间</title>'));
 const studio=await fetch(address+'/studio/');
 assert.equal(studio.status,200);
 assert.match(await studio.text(),/AgentScape/);
 const life=await fetch(address+'/apps/life/');
 assert.equal(life.status,200);
 const lifeHtml=await life.text();
 assert.ok(lifeHtml.includes('晨光街区'),'packaged Life page');
 const lifeScripts=[...lifeHtml.matchAll(/<script[^>]+src="([^"]+)"/g)].map(match=>match[1]);
 assert.ok(lifeScripts.length,'packaged Life JavaScript reference');
 for(const path of lifeScripts) {
   const asset=await fetch(new URL(path,life.url));
   assert.equal(asset.status,200);
   assert.match(asset.headers.get('content-type'),/javascript/);
   await asset.body.cancel();
 }
 const assetPath=homeHtml.match(/src="([^\"]+home-[^\"]+\\.js)"/)?.[1];
 assert.ok(assetPath,'homepage JS asset reference exists');
 assert.equal((await fetch(address+assetPath)).status,200);
 assert.equal((await fetch(address+'/missing-page')).status,404);
 console.log('Installed npm web CLI serves homepage, Studio, standalone Life and bundled assets');
} finally { server.kill('SIGTERM'); }
`);
  execFileSync(process.execPath, ['web.mjs'], { cwd: consumer, stdio: 'inherit' });
  writeFileSync(join(consumer,'life-district.mjs'),readFileSync(join(root,'examples/life-sdk/district.mjs')));
  for (const command of ['create','reopen']) {
    execFileSync(process.execPath,['life-district.mjs',command],{cwd:consumer,stdio:'inherit'});
  }
  // Build the custom player with the actual authored bundle, only from installed packages.
  const lifePlayer=join(consumer,'life-player');mkdirSync(join(lifePlayer,'public'),{recursive:true});
  for(const file of ['index.html','player.js'])
    writeFileSync(join(lifePlayer,file),readFileSync(join(root,'examples/life-sdk',file)));
  writeFileSync(join(lifePlayer,'public/life-district.bundle.json'),readFileSync(join(consumer,'life-district.bundle.json')));
  execFileSync(process.execPath,[join(consumer,'node_modules/agentscape3d-engine/cli.mjs'),'assets','public'],{cwd:lifePlayer,stdio:'inherit'});
  execFileSync(process.execPath,[join(consumer,'node_modules/vite/bin/vite.js'),'build','--base','/life-player/'],{cwd:lifePlayer,stdio:'inherit'});
  if(!readFileSync(join(lifePlayer,'dist/life-district.bundle.json')).equals(readFileSync(join(consumer,'life-district.bundle.json'))))
    throw new Error('Authored bundle changed in player build');
  writeFileSync(join(consumer, 'table.json'), readFileSync(join(root, 'examples/recipes/table.json')));
  writeFileSync(join(consumer, 'create.mjs'), `
import { AgentScape } from 'agentscape3d-engine';
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const scene = await AgentScape.open();
try {
 const asset = JSON.parse(await readFile('table.json','utf8'));
 const result = await scene.addModel({id:'table',asset,level:'physical'});
 assert.equal(result.status,'succeeded');
 await scene.setStyle('builtin://toon');
 await writeFile('project.json',JSON.stringify((await scene.save()).value));
} finally {scene.close();}
`);
  writeFileSync(join(consumer, 'restore.mjs'), `
import { AgentScape } from 'agentscape3d-engine';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const scene = await AgentScape.open({bundle:JSON.parse(await readFile('project.json','utf8'))});
try {
 const state=scene.observe();
 assert.equal(state.objects.length,1); assert.equal(state.objects[0].physicsRegistered,true);
 assert.equal(state.style.id,'builtin/toon');
 console.log(JSON.stringify({freshProcess:true,objects:1,physics:true,style:'builtin/toon'}));
} finally {scene.close();}
`);
  execFileSync(process.execPath, ['create.mjs'], { cwd: consumer, stdio: 'inherit' });
  const restoration = execFileSync(process.execPath, ['restore.mjs'], { cwd: consumer, encoding: 'utf8' });
  writeFileSync(join(consumer, 'code.mjs'), `
import { AgentScape } from 'agentscape3d-engine';
import { startServer } from 'agentscape3d-engine/mcp';
import { connect } from 'agentscape3d-engine/client';
import assert from 'node:assert/strict';
const world=await AgentScape.open({codeExecution:{mode:'worker-wasm'}});
let restored;
try {
 await world.addModel({id:'code_cube',asset:{kind:'three-code',source:'export function createAsset(THREE) { const g=new THREE.Group(); g.add(new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshStandardMaterial())); return g; }'}});
 const bundle=(await world.save()).value;
 world.close();
 restored=await AgentScape.open({bundle});
 assert.equal(restored.observe().objects[0].id,'code_cube');
 const server=await startServer({tokens:[{identity:'test',token:'standalone-sdk-test-token-32-characters'}],port:0,root:'.sessions',dataRoot:'.assets'});
 const owner=await connect({url:'http://127.0.0.1:'+server.port+'/mcp',token:'standalone-sdk-test-token-32-characters'});
 try {
   const world=(await owner.execute('world.create')).data.worldSessionId;
   assert.deepEqual((await owner.execute('commerce.status',{}, {world})).data.value,{configured:false});
   assert.equal((await owner.operations()).find(spec=>spec.name==='commerce.mutate').requestId,'required');
   await owner.execute('world.close',{}, {world});
 } finally { await owner.close(); await server.close(); }
 console.log('Installed SDK code Worker, save/restore and MCP entry passed');
} finally {restored?.close();world.close();}
`);
  execFileSync(process.execPath, ['code.mjs'], { cwd: consumer, stdio: 'inherit' });
  // A clean consumer must share the same Three.js constructors with NativeSceneHost.
  writeFileSync(join(consumer, 'native.mjs'), `
import { AgentScape, attachNativeScene } from 'agentscape3d-engine';
import * as THREE from 'three';
import assert from 'node:assert/strict';
assert.equal(AgentScape.attach, attachNativeScene);
const scene = new THREE.Scene();
const retained = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
scene.add(retained);
const renderer = {
  render() { throw new Error('HOST_RENDER_CALLED'); },
  dispose() { throw new Error('HOST_RENDERER_DISPOSED'); },
  extensions: { has: () => false }
};
const renderBefore = renderer.render;
const session = await AgentScape.attach({
  scene, camera: new THREE.PerspectiveCamera(), renderer, autoStart: false,
  colliders: [{ shape: 'box', halfExtents: [8, .1, 8], translation: [0, -.1, 0] }]
});
try {
  assert.equal(session.scene.native.scene, scene);
  assert.equal(session.scene.capabilities.ownsRenderer, false);
  const result = await session.scene.addModel({
    id: 'consumer_native_cup', asset: 'builtin://cup', position: [0, 2, 0]
  });
  assert.equal(result.status, 'succeeded');
  assert.equal(session.scene.observe().objects[0].physicsRegistered, true);
  assert.equal(scene.children.includes(session.scene.native.root), true);
  await assert.rejects(session.scene.save(), error => error.code === 'NATIVE_PROJECT_SAVE_UNSUPPORTED');
} finally {
  session.close();
}
assert.deepEqual(scene.children, [retained]);
assert.equal(renderer.render, renderBefore);
retained.geometry.dispose();
retained.material.dispose();
console.log('Installed SDK native Three.js attach, physics, detach and instance identity passed');
`);
  execFileSync(process.execPath, ['native.mjs'], { cwd: consumer, stdio: 'inherit' });
  writeFileSync(join(consumer, 'portal-source.json'), readFileSync(join(root, 'public/code-projects/portal.json')));
  writeFileSync(join(consumer, 'code-project-create.mjs'), `
import {AgentScape,parseCodeProject} from 'agentscape3d-engine';
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const project=await parseCodeProject(await readFile('portal-source.json','utf8'));
const host=await AgentScape.openProject({project,authorized:true,autoStart:false});
try {
 const api=host.scene;
 assert.equal(api.observe().project.total,2);
 const job=api.interact({action:'custom',target:'portal',name:'teleport',args:{destination:'garden'}});
 assert.equal((await api.waitJob(job.id)).result.verification.status,'verified');
 await api.addModel({id:'table',asset:JSON.parse(await readFile('table.json','utf8')),level:'physical'});
 await writeFile('code-project.json',JSON.stringify((await api.save()).value));
} finally {host.close();}
`);
  writeFileSync(join(consumer, 'code-project-restore.mjs'), `
import {AgentScape} from 'agentscape3d-engine';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const host=await AgentScape.openProject({project:await readFile('code-project.json','utf8'),authorized:true,autoStart:false});
try {
 assert.equal(host.scene.inspect('traveller').state.zone,'garden');
 assert.equal(host.scene.observe().objects[0].id,'table');
 const job=host.scene.interact({action:'custom',target:'portal',name:'teleport',args:{destination:'entrance'}});
 assert.equal((await host.scene.waitJob(job.id)).result.verification.status,'verified');
 console.log('Installed SDK code project and fresh-process behavior/state/assets restore passed');
} finally {host.close();}
`);
  execFileSync(process.execPath, ['code-project-create.mjs'], { cwd: consumer, stdio: 'inherit' });
  execFileSync(process.execPath, ['code-project-restore.mjs'], { cwd: consumer, stdio: 'inherit' });
  writeFileSync(join(consumer, 'multi-file.json'), "{\"schema\":\"agentscape.code-project\",\"schemaVersion\":1,\"id\":\"sdk_multifile\",\"name\":\"SDK MultiFile\",\"entry\":\"main.js\",\"source\":\"import { hue } from './lib/hue.js';\\nimport shader from './shaders/example.glsl';\\nexport function createProject({THREE}) {\\n  return {scene:new THREE.Scene(),camera:new THREE.PerspectiveCamera(),\\n    renderer:{render(){},extensions:{has:()=>false}},\\n    setup({scene}) {scene.registerEntity({id:'widget',read:()=>({hue,shader})});}};\\n}\",\"files\":{\"lib/hue.js\":\"import {Color} from 'three'; export const hue=new Color('#ff0000').getHexString();\",\"shaders/example.glsl\":\"uniform float time;\"},\"resources\":{}}");
  writeFileSync(join(consumer, 'multi-file.mjs'), "import {AgentScape,parseCodeProject} from 'agentscape3d-engine';\nimport assert from 'node:assert/strict';\nimport {readFile} from 'node:fs/promises';\nconst project=await parseCodeProject(await readFile('multi-file.json','utf8'));\nconst first=await AgentScape.openProject({project,authorized:true,autoStart:false});\nlet second;\ntry {\n assert.deepEqual(first.scene.inspect('widget').state,{hue:'ff0000',shader:'uniform float time;'});\n const saved=(await first.save()).value;\n assert.equal(saved.files['lib/hue.js'].includes('Color'),true);\n second=await AgentScape.openProject({project:saved,authorized:true,autoStart:false});\n assert.deepEqual(second.scene.inspect('widget').state,{hue:'ff0000',shader:'uniform float time;'});\n console.log('Installed SDK multi-file JS/GLSL imports, host THREE and round-trip passed');\n} finally { first.close(); second?.close(); }");
  execFileSync(process.execPath, ['multi-file.mjs'], { cwd: consumer, stdio: 'inherit' });
  const report = { version: packed.version, node: process.version, platform: process.platform,
    sha256: createHash('sha256').update(readFileSync(join(temporary, packed.filename))).digest('hex'),
    files: { core: packed.files.map(file => file.path), engine: enginePacked.files.map(file => file.path), studio: studioPacked.files.map(file => file.path), extras:extrasPacked.files.map(file=>file.path) },
    installation, restoration: JSON.parse(restoration.trim()) };
  mkdirSync(join(root, '.tmp-release'), { recursive: true });
  writeFileSync(join(root, '.tmp-release/sdk-install.json'), JSON.stringify(report, null, 2));
  console.log('Standalone SDK installation and fresh-process project restore passed');
} finally {
  if (dirname(temporary) !== resolve(tmpdir()) || !basename(temporary).startsWith('agentscape-sdk-verify-')) throw new Error('Unsafe cleanup path');
  rmSync(temporary, { recursive: true, force: true });
}
