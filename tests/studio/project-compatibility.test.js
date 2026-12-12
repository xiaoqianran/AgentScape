import {it,expect} from 'vitest';
// Load the parser and ZIP codec during test collection, not inside the first timed assertion.
import '../../application/native-scene/CodeProject.js';
import 'three/addons/libs/fflate.module.js';
import {importSourceFolder,importSourceZip,exportSourceFolder} from '../../apps/studio/code-project/SourceFolder.js';
import {projectCompatibility,repairOperations,visualOperations} from '../../apps/studio/code-project/ProjectCompatibility.js';
import {prepareResourceBlocks,storeResourceBlocks,restoreResourceBlocks} from '../../apps/studio/persistence/AuthoringWorldStore.js';
import {analyzeThreeEntry} from '../../apps/shared/ThreeSourceAdapter.js';

function folder(entries){
  return importSourceFolder(Object.entries(entries).map(([name,text])=>({
    webkitRelativePath:'world/'+name,size:text.length,text:async()=>text,arrayBuffer:async()=>new TextEncoder().encode(text).buffer
  })));
}

it('keeps the page and editable CSS across ZIP roundtrips',async()=>{
  const project=await folder({'index.html':'<!doctype html><link href="main.css"><body><canvas></canvas><script src="main.js"></script>',
    'main.js':'document.title="page";','main.css':'canvas{display:block}'});
  expect(projectCompatibility(project).mode).toBe('html');
  expect(project.files['main.css']).toContain('display');
  const restored=await importSourceZip(await exportSourceFolder(project));
  expect(restored.source).toBe(project.source);
  expect(restored.files).toEqual(project.files);
});

it('repairs only real module tokens and reports unsupported imports',async()=>{
  const project={entry:'main.js',source:`// import 'three/examples/jsm/controls/OrbitControls.js'
import 'three/examples/jsm/controls/OrbitControls';
import 'unavailable';
export function createProject(){}`};
  expect(projectCompatibility(project).issues[0]).toContain('unavailable');
  const [patch]=await repairOperations(project);
  expect(patch.content).toContain("import 'three/addons/controls/OrbitControls.js'");
  expect(patch.content).toContain('// import \'three/examples');
});

it('writes a bounded visual patch into the original source and supports repeated updates',async()=>{
  const project=await folder({'main.js':`import * as T from 'three';
const scene=new T.Scene(),camera=new T.PerspectiveCamera(),renderer=new T.WebGLRenderer();
const box=new T.Mesh();scene.add(box);renderer.render(scene,camera);`});
  const snapshot={overrides:{source_box:{position:[1,2,3],visible:false}}};
  const [patch]=await visualOperations(project,snapshot);
  expect(patch.path).toBe('main.js');
  expect(patch.content).toContain('box.position.fromArray([1,2,3])');
  expect(analyzeThreeEntry(patch.content,'main.js',{}).adapted).toBe(true);
  expect(await visualOperations(await folder({'main.js':patch.content}),snapshot)).toEqual([]);
});

it('reuses unchanged blocks, reconstructs bytes and detects corruption',async()=>{
  const record=tail=>({document:{project:{schema:'agentscape.code-project',resources:{file:{base64:'A'.repeat(4194304)+tail}}}}});
  const pack=async(value,previous)=>storeResourceBlocks(value,await prepareResourceBlocks(value.document.project),previous);
  const prior=await pack(record('AAAA'));
  const next=await pack(record('BBBB'),prior);
  const [head,tail]=next.chunks[0].hashes;
  expect(next.blocks[head]).toBe(prior.blocks[head]);
  expect(next.blocks[tail]).not.toBe(prior.blocks[tail]);
  expect(await restoreResourceBlocks(structuredClone(next))).toEqual(record('BBBB'));
  next.blocks[tail]=new Blob(['bad']);
  await expect(restoreResourceBlocks(next)).rejects.toThrow('PROJECT_BLOCK_CORRUPT');
});
