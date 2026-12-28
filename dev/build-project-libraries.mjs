// Build text snapshots only. Importing the catalogue never evaluates vendor code.
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { execFileSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = resolve(root, 'application/native-scene/library-cache');
await mkdir(out,{recursive:true});
const legacyRoot=resolve(root,'dev/three-r187');
// The legacy vendor is installed under its own strict, locked peer tree.
// Cache generation never imports this tree into the active host.
if(!process.env.npm_execpath)throw Error('Run npm run libraries:build to prepare the offline catalogue');
execFileSync(process.execPath,[process.env.npm_execpath,'ci','--prefix',legacyRoot,'--strict-peer-deps','--ignore-scripts','--no-audit','--no-fund'],{stdio:'inherit'});
// A sandboxed page cannot read the parent's Three namespace. Load only the
// requested builds and share one core through the page import map.
const pageBuilds=[];
for(const profile of ['current','r187']){
const pageEntries=[];
const threeRoot=profile==='r187'?resolve(legacyRoot,'node_modules/three'):resolve(root,'node_modules/three');
for(const [specifier,build] of Object.entries({'three':'module','three/tsl':'tsl','three/webgpu':'webgpu','agentscape/three-core':'core'})){
  const text=(await readFile(resolve(threeRoot,'build/three.'+build+'.js'),'utf8'))
    .replaceAll("from './three.core.js'","from 'agentscape/three-core'")
    .replaceAll("from './three.tsl.js'","from 'three/tsl'");
  await writeFile(resolve(out,'page-'+profile+'-'+build+'.js'),'export default '+JSON.stringify(text)+';\n');
  pageEntries.push(JSON.stringify(specifier)+':()=>import("./page-'+profile+'-'+build+'.js").then(m=>m.default)');
}
pageBuilds.push(JSON.stringify(profile)+':{'+pageEntries.join(',')+'}');
}
await writeFile(resolve(out,'pages.js'),'export const pageProfiles={'+pageBuilds.join(',')+'};\n');
const extras = ['scope','trail','spatial','particles'];
const vendors = ['meshline','three-mesh-bvh','three.quarks','@tweenjs/tween.js','camera-controls',
  'postprocessing','three-custom-shader-material/vanilla','tweakpane','yuka','xstate',
  '@pixiv/three-vrm','@pixiv/three-vrm-animation'];
const addons = ['controls/OrbitControls','controls/TransformControls','loaders/GLTFLoader',
  'geometries/DecalGeometry','utils/BufferGeometryUtils','libs/lil-gui.module.min',
  'libs/meshopt_decoder.module','animation/CCDIKSolver','animation/AnimationClipCreator',
  'controls/PointerLockControls','controls/DragControls','math/Octree','math/Capsule',
  'loaders/DRACOLoader','loaders/KTX2Loader','loaders/RGBELoader','objects/Water','objects/Sky',
  'objects/Reflector','geometries/RoundedBoxGeometry','postprocessing/EffectComposer',
  'postprocessing/RenderPass','postprocessing/UnrealBloomPass','postprocessing/OutputPass',
  'postprocessing/ShaderPass','postprocessing/FilmPass','shaders/FXAAShader','controls/MapControls'];
const catalogue = [];
const legacyCatalogue = [];
// data: modules have no relative base URL. Keep the loader's normal overrides,
// but make the stock Draco/Basis binaries work when disconnected.
async function embedDecoders(source, input) {
  const pattern = /new URL\(\s*'(\.\.\/libs\/(?:draco|basis)\/(?:gltf\/)?[\w.]+)'\s*,\s*import\.meta\.url\s*\)\.toString\(\)/g;
  const urls = [...source.matchAll(pattern)];
  if (urls.length !== (input.endsWith('DRACOLoader.js') ? 5 : 2)) throw Error('Review Three decoder paths');
  for (const [expression,path] of urls) {
    const data = await readFile(resolve(dirname(input),path),'base64');
    const mime = path.endsWith('.wasm')?'application/wasm':'text/javascript';
    source = source.replace(expression,JSON.stringify('data:'+mime+';base64,'+data));
  }
  return source;
}
// Upstream r0.18.0 installs eight shared ShaderChunk entries on import. Inline
// those GLSL fragments at build time instead. Retain the explicit registration
// export and attribution. Fail a dependency upgrade if the layout changes.
function isolateQuarks(source) {
  const chunks = new Map([...source.matchAll(/^var ((?:soft|tile)_\w+) = `([^`]*)`;/gm)].map(m=>[m[1],m[2]]));
  if (chunks.size!==8 || !/^registerShaderChunks\(\);/m.test(source)) throw Error('Review three.quarks shader registration');
  const isolated = source.replace(/^registerShaderChunks\(\);/m,'')
    .replace(/#include <((?:soft|tile)_\w+)>/g,(match,key)=>chunks.get(key) ?? match);
  if (/#include <(?:soft|tile)_/.test(isolated)) throw Error('Missing three.quarks shader');
  return isolated;
}
const json = async path => JSON.parse(await readFile(path,'utf8'));
async function notice(dir) {
  const file = (await readdir(dir)).find(f=>/^license(\.md|\.txt)?$/i.test(f));
  if (file) return readFile(resolve(dir,file),'utf8');
  // The published Tweakpane bundle supplies the attribution in its header only.
  if (dir === resolve(root,'node_modules/tweakpane')) {
    const header = (await readFile(resolve(dir,'dist/tweakpane.js'),'utf8')).split('\n')[0];
    const mit = await readFile(resolve(root,'LICENSE'),'utf8');
    if (header.includes('MIT license') && mit.includes('Permission is hereby')) return header+'\n'+mit.slice(mit.indexOf('Permission is hereby'));
  }
  throw Error('Missing license in '+dir);
}
for (const name of [...extras.map(id=>'agentscape3d-extras/'+id), ...vendors,
    ...addons.map(id=>'three/addons/'+id+'.js'), ...addons.map(id=>'legacy:three/addons/'+id+'.js')]) {
  const legacy=name.startsWith('legacy:')||name==='postprocessing';
  const specifier=name.replace(/^legacy:/,'');
  const local = name.startsWith('agentscape3d-extras/');
  const pkg = specifier.split('/').slice(0,specifier.startsWith('@')?2:1).join('/');
  const dir = resolve(root,local?'sdk/extras':(legacy?'dev/three-r187/':'')+'node_modules/'+pkg);
  const {version,module} = await json(resolve(dir,'package.json'));
  const decoder = /\/(DRACO|KTX2)Loader\.js$/.test(name);
  const input = local ? resolve(dir,name.split('/')[1]+'.js') :
    (module && specifier===pkg ? resolve(dir,module) : legacy?resolve(dir,specifier.replace(/^three\/addons\//,'examples/jsm/')):fileURLToPath(import.meta.resolve(name)));
  const bundle = await rolldown({cwd:root,input,platform:'browser',
    plugins:[{name:'local-quarks-shaders',
      resolveId(id) {
        if (local && id==='meshline/dist/index.js') return {id:'meshline',external:true};
        if (local && id==='./quarks.js') return {id:'three.quarks',external:true};
      },
      transform(source,id) {
        if (decoder && resolve(id)===input) return embedDecoders(source,input);
        if (name==='three.quarks' && source.includes('function registerShaderChunks(')) return isolateQuarks(source);
      }
    }],
    external:id=>id==='three'||(local && vendors.includes(id))});
  try {
    const {output} = await bundle.generate({format:'es',codeSplitting:false,minify:{compress:true,mangle:true}});
    if (output.length!==1 || output[0].type!=='chunk' || output[0].imports.some(id=>id!=='three'&&!vendors.includes(id)))
      throw Error('Unresolved dependencies for '+name);
    let license = await notice(dir);
    if (decoder) {
      const notices = name.endsWith('/KTX2Loader.js') ? ['ktx-parse','zstddec','Apache-2.0'] : ['Apache-2.0'];
      license+='\nDraco / Basis Universal (Apache-2.0). Loader modified to inline decoder data.';
      for (const file of notices) license+='\n'+await readFile(resolve(root,'dev/library-notices',file+'.txt'),'utf8');
    }
    if(name.includes('/meshopt_decoder.')) license+='\n'+(await readFile(input,'utf8')).split('\n').slice(0,2).join('\n');
    if (name==='three.quarks') license+='\n'+await notice(resolve(root,'node_modules/quarks.core'));
    const source = '// '+specifier+'@'+version+'\n'+license.split(/\r?\n/).map(s=>'// '+s).join('\n')+'\n'+output[0].code;
    const hash = createHash('sha256').update(source).digest('hex');
    if(name==='three.quarks') await writeFile(resolve(root,'sdk/extras/quarks.js'),source+'\n');
    const file = name.replace(/[^a-z0-9-]/gi,'_')+'.js';
    await writeFile(resolve(out,file),'export default '+JSON.stringify(source)+';\n');
    (legacy?legacyCatalogue:catalogue).push(JSON.stringify(specifier)+': {version:'+JSON.stringify(version)+',hash:"'+hash+'",load:()=>import("./'+file+'").then(m=>m.default)}');
  } finally { await bundle.close(); }
}
await writeFile(resolve(out,'index.js'),'export const libraries = {\n'+catalogue.join(',\n')+'\n};\nexport const legacyLibraries={...libraries,\n'+legacyCatalogue.join(',\n')+'\n};\n');
console.log('Prepared '+catalogue.length+' offline project libraries');
