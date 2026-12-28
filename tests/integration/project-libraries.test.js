import {it, expect, vi} from 'vitest';
import * as THREE from 'three';
import { createScope } from 'agentscape3d-extras/scope';
import { createTrail } from 'agentscape3d-extras/trail';
import { createSpatialIndex } from 'agentscape3d-extras/spatial';
import { openCodeProject } from '../../application/native-scene/CodeProject.js';
import { listProjectLibraries } from '../../application/native-scene/ProjectLibraries.js';
import { compileCodeProjectModules } from '../../application/native-scene/CodeProjectModules.js';
import { importSourceFolder, exportSourceFolder, importSourceZip } from '../../apps/studio/code-project/SourceFolder.js';
import { buildCodeProject } from '../../apps/shared/node/WorldCompiler.js';

const project = source => ({schema:'agentscape.code-project',schemaVersion:1,id:'libraries',name:'test',source,entry:'main.js'});
async function evaluate(input,snapshots={}) {
  const code=await compileCodeProjectModules(input,snapshots);
  return import(/* @vite-ignore */ 'data:text/javascript,'+encodeURIComponent(code));
}

it('loads every catalogued library as real ESM without scheduling frames or changing shared shaders',async()=>{
  const before={...THREE.ShaderChunk};
  const frame=vi.fn();
  vi.stubGlobal('requestAnimationFrame',frame);
  try {
    const catalogue=listProjectLibraries();
    expect(catalogue.length).toBeGreaterThanOrEqual(34);
    for (const {specifier,available} of catalogue) {
      if(!available){
        await expect(evaluate(project("import * as lib from '"+specifier+"'"))).rejects.toThrow("PROJECT_LIBRARY_REQUIRES_THREE");
        continue;
      }
      const mod=await evaluate(project("import * as lib from '"+specifier+"'; export async function createProject(){return [lib,await import('"+specifier+"')]}"));
      try {
        const [namespace,lazy]=await mod.createProject({THREE});
        expect(Object.keys(namespace).length,specifier).toBeGreaterThan(0);
        expect(namespace===lazy,specifier).toBe(true);
      } finally {mod.releaseProjectModules();}
    }
    expect(frame).not.toHaveBeenCalled();
    expect(THREE.ShaderChunk).toEqual(before);
  } finally {vi.unstubAllGlobals();}
},30000);

it('updates a bounded trail in parent-local space, sleeps, and releases only owned resources',()=>{
  const root=new THREE.Scene(), target=new THREE.Group(), parent=new THREE.Group();
  parent.position.x=4;parent.scale.set(2,1,3);
  root.add(target,parent);
  const trail=createTrail({target,lifetime:1,capacity:3});
  parent.add(trail.object);
  const positions=trail.object.geometry.attributes.position;
  expect(trail.update(.1)).toBe(false);
  for(let i=1;i<=5;i++) {target.position.x=i; expect(trail.update(.1)).toBe(true);}
  expect(positions).toBe(trail.object.geometry.attributes.position);
  expect(positions.getX(0)).toBeCloseTo(-.5);
  expect(positions.getX(4)).toBeCloseTo(.5);
  expect(trail.update(0)).toBe(true);
  expect(()=>trail.update(-1)).toThrow('INVALID_DELTA');
  parent.scale.x=0;
  expect(()=>trail.update(.1)).toThrow('SINGULAR');
  parent.scale.x=2;
  expect(trail.update(2)).toBe(false);
  const drop=vi.fn();
  trail.object.geometry.addEventListener('dispose',drop);
  trail.dispose(); trail.dispose();
  expect(drop).toHaveBeenCalledOnce();
  expect(parent.children.length).toBe(0);
  expect(target.parent===root).toBe(true);
});

it('uses static BVH without changing mesh prototypes, index buffers, or taking control of the scene',()=>{
  const mesh=new THREE.Mesh(new THREE.BoxGeometry().toNonIndexed());
  const parent=new THREE.Group();parent.add(mesh);parent.position.z=-4;parent.scale.set(1,1,2);
  const cast=new THREE.Raycaster(new THREE.Vector3(),new THREE.Vector3(0,0,-1));
  const original=mesh.raycast;
  const index=createSpatialIndex([mesh]);
  expect(index.intersect(cast)[0].distance).toBeCloseTo(3);
  expect(index.intersect(cast,{exclude:mesh})).toHaveLength(0);
  expect(mesh.raycast===original).toBe(true);
  expect(mesh.geometry.index).toBeNull();
  mesh.geometry.translate(0,0,-1);index.refit(mesh);
  expect(index.intersect(cast)[0].distance).toBeCloseTo(5);
  mesh.geometry=new THREE.BoxGeometry();
  expect(()=>index.intersect(cast)).toThrow('REBUILD_REQUIRED');
  index.rebuild(mesh);index.dispose();
  expect(()=>index.intersect(cast)).toThrow('INDEX_CLOSED');
});

it('cleans up partial factories in reverse order, retaining the original failure',async()=>{
  const log=[],report=vi.spyOn(console,'error').mockImplementation(()=>{});
  try {
    await expect(openCodeProject({project:project('export {}'),authorized:true,loadModule:async()=>({
      createProject({onDispose}) {
        onDispose(()=>log.push('first'));
        onDispose(()=>{log.push('last');throw Error('secondary')});
        throw Error('primary');
      }
    })})).rejects.toThrow('primary');
    expect(log).toEqual(['last','first']);
    expect(report).toHaveBeenCalledOnce();
  } finally {report.mockRestore();}
});

it('embeds dependencies for virtual compilation and refuses collisions, drift and corrupt copies',async()=>{
  const entry='main.js',files={[entry]:"import {createTrail} from 'agentscape3d-extras/trail';export function createProject(){return createTrail}"};
  const built=await buildCodeProject({files,entry,id:'snapshots'});
  const path='agentscape-libs/meshline.js';
  const original=built.files[path];
  expect(original).toContain('sha256:');
  const mismatch = {...built,files:{...built.files,'package.json':'{"dependencies":{"meshline":"^2.0.0"}}'}};
  await expect(compileCodeProjectModules(mismatch)).rejects.toThrow('PROJECT_LIBRARY_VERSION_MISMATCH');
  for(const [value,reason] of [['user code','COLLISION'],[original+' ','HASH_MISMATCH'],[original.replace('sha256:','sha256:0'),'VERSION_MISMATCH']]){
    built.files[path]=value;
    await expect(compileCodeProjectModules(built)).rejects.toThrow('PROJECT_LIBRARY_'+reason);
  }
});

it('round trips an unmodified native entry through folder and ZIP with aliases and owned cleanup',async()=>{
  const source=`import * as THREE from 'three';
import {createTrail as trace} from 'agentscape3d-extras/trail';
const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(),renderer=new THREE.WebGLRenderer();
const target=new THREE.Group();
const tail=trace({target});
scene.add(target,tail.object);
renderer.render(scene,camera);`;
  const input=await importSourceFolder([{webkitRelativePath:'native/main.js',size:source.length,text:async()=>source}]);
  const restored=await importSourceZip(await exportSourceFolder(input));
  expect(restored.files['main.js']).toBe(source);
  const module=await evaluate(restored);
  const scope=createScope();
  try {
    const instance=await module.createProject({onDispose:scope.own,THREE:{...THREE,WebGLRenderer:class{render(){} dispose(){}}}});
    expect(instance.scene.children[1] instanceof THREE.Mesh).toBe(true);
    scope.dispose();
    expect(instance.scene.children).toHaveLength(1);
    instance.dispose();
  } finally {module.releaseProjectModules();}
});

it('shares particle batches and protects borrowed material over 50 attach/dispose cycles',async()=>{
  const {createParticleLayer}=await import('agentscape3d-extras/particles');
  const material=new THREE.MeshBasicMaterial(),drop=vi.fn();
  material.addEventListener('dispose',drop);
  const scene=new THREE.Scene();
  const other=createParticleLayer();
  scene.add(other.object,other.add({material}).emitter);
  for(let i=0;i<50;i++){
    const layer=createParticleLayer();
    scene.add(layer.object,layer.add({material}).emitter,layer.add({material}).emitter);
    layer.update(.1);
    expect(layer.object.batches).toHaveLength(1);
    layer.dispose();layer.dispose();
    expect(scene.children).toHaveLength(2);
    other.update(.05);
  }
  other.dispose();
  expect(scene.children).toHaveLength(0);
  expect(drop).not.toHaveBeenCalled();
  material.dispose();
});

it('reports the legacy profile rather than silently reusing r187 addon snapshots',async()=>{
  if(THREE.REVISION==='187')return;
  const {legacyLibraries}=await import('../../application/native-scene/library-cache/index.js');
  const specifier='three/addons/controls/OrbitControls.js',lib=legacyLibraries[specifier];
  const input=project("import {OrbitControls} from 'three/addons/controls/OrbitControls.js'");
  input.files={'agentscape-libs/three_addons_controls_OrbitControls_js.js':'// AgentScape '+specifier+' '+lib.version+' sha256:'+lib.hash+'\n'+await lib.load()};
  await expect(evaluate(input)).rejects.toThrow('PROJECT_LIBRARY_REQUIRES_THREE');
});
