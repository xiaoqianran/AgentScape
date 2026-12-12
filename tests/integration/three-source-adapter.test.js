import {it,expect,vi} from 'vitest';
import * as THREE from 'three';
import {analyzeThreeEntry,generateThreeFactory} from '../../apps/shared/ThreeSourceAdapter.js';
import {importSourceFolder,exportSourceFolder,importSourceZip} from '../../apps/studio/code-project/SourceFolder.js';
import {compileCodeProjectModules} from '../../application/native-scene/CodeProjectModules.js';
import {createNativeSemantics} from '../../application/native-scene/NativeSemantics.js';

const source=`import {Scene as S,PerspectiveCamera,Mesh,WebGLRenderer} from 'three';
import {speed} from './params.js';
const world=new S(),eye=new PerspectiveCamera(),output=new WebGLRenderer();
document.body.appendChild(output.domElement);
const fridgeDoor=new Mesh();
world.add(fridgeDoor);
function openDoor(){fridgeDoor.rotation.y+=speed;}
function draw(){requestAnimationFrame(draw);openDoor();output.render(world,eye);}
draw();`;
it('keeps the original and relative imports, transfers animation to Studio, associates code with exact mesh',async()=>{
  const inputs=Object.entries({'src/main.js':source,'src/params.js':'export const speed=0.2;'}).map(([path,value])=>({
    webkitRelativePath:'demo/'+path,size:value.length,text:async()=>value
  }));
  const project=await importSourceFolder(inputs);
  expect(project.entry).toBe('src/agentscape-entry.js');
  expect(project.files['src/main.js']).toBe(source);
  const restored=await importSourceZip(await exportSourceFolder(project));
  expect(restored.source).toBe(project.source);
  const module=await import(/* @vite-ignore */'data:text/javascript,'+encodeURIComponent(await compileCodeProjectModules(restored)));
  const dispose=vi.fn();
  try{
    const instance=await module.createProject({THREE:{...THREE,WebGLRenderer:class{dispose=dispose}}});
    const {scene,sourceHints}=instance;
    const [door]=scene.children;
    expect(door.rotation.y).toBeCloseTo(.2);
    instance.update({timestamp:16});
    expect(door.rotation.y).toBeCloseTo(.4);
    const item=createNativeSemantics(scene,{source:sourceHints}).scan().items[0];
    expect(item).toMatchObject({category:'door',code:{entry:'src/main.js',variable:'fridgeDoor',actions:['openDoor']}});
    instance.dispose();
    instance.update({timestamp:32});
    expect(door.rotation.y).toBeCloseTo(.4);
    expect(dispose).toHaveBeenCalledOnce();
  }finally{module.releaseProjectModules();}
});
it('schedules callbacks on project time and cancels them on dispose',async()=>{
  const main=source+`
    const id=window.setInterval((amount)=>fridgeDoor.position.x+=amount,100,2);
    const old=setTimeout(()=>fridgeDoor.position.x=999,10);
    window.clearTimeout(old);
    setTimeout(()=>clearInterval(id),340);
    setInterval(()=>fridgeDoor.position.y++,200);`;
  const plan=analyzeThreeEntry(main,'main.js');
  const factory=generateThreeFactory(plan).replace(plan.imports,
    'const speed=0,S=class{add(o){this.door=o}},PerspectiveCamera=class{},WebGLRenderer=class{dispose(){}},Mesh=class{position={x:0,y:0};rotation={y:0}};');
  const {createProject}=await import(/* @vite-ignore */'data:text/javascript,'+encodeURIComponent(factory));
  const project=await createProject({});
  const pos=project.scene.door.position;
  for(const dt of [0,.05,.05,.2,.05,.2])project.update({dt});
  expect(pos).toEqual({x:4,y:2});
  project.dispose();
  project.update({dt:5});
  expect(pos).toEqual({x:4,y:2});
  for(const extra of ['function setTimeout(){}','setTimeout("alert(1)", 10);']){
    expect(analyzeThreeEntry(main+extra,'main.js').adapted).toBe(false);
  }
});
it('resolves an explicit Vite module among multiple nonstandard file names',async()=>{
  const page=html=>Object.entries({'index.html':html,'src/view.js':source,'src/params.js':'export const speed=1;'})
    .map(([path,value])=>({webkitRelativePath:'demo/'+path,size:value.length,text:async()=>value,
      arrayBuffer:async()=>new TextEncoder().encode(value).buffer}));
  const html='<!-- <script type="module" src="bad.js"></script> --><script src="/src/view.js" type="module"></script>';
  const project=await importSourceFolder(page(html));
  expect(project.entry).toBe('src/agentscape-entry.js');
  expect(project.files['src/view.js']).toBe(source);
  const inline='<html><script type="importmap">{}</script><script type="module">'+source+'</script></html>';
  expect((await importSourceFolder(page(inline))).entry).toBe('agentscape-entry.js');
  for(const shell of ['<link rel="stylesheet" href="style.css">','<canvas id="app"></canvas>']){
    const document='<!doctype html><html><body>'+shell+html+'</body></html>';
    expect((await importSourceFolder(page(document))).entry).toBe('src/agentscape-entry.js');
    expect((await importSourceFolder(page(document.replace(shell,'<button>Start</button>')))).entry).toBe('index.html');
  }
  await expect(importSourceFolder(page(html+html))).rejects.toThrow('ENTRY_NOT_FOUND');
  await expect(importSourceFolder(page(html.replace('/src/view.js','https://example.org/view.js')))).rejects.toThrow('ENTRY_NOT_FOUND');
});

it('scopes only renderer canvas references and transfers top-level controllers to the host',()=>{
  const text=source.replace('new WebGLRenderer()',"new WebGLRenderer({canvas:document.querySelector('#app')})")+
    "import {OrbitControls as Orbit} from 'three/examples/jsm/controls/OrbitControls';"+
    "const controls=new Orbit(eye,output.domElement);const unrelated=document.querySelector('#menu');";
  const plan=analyzeThreeEntry(text,'main.js');
  expect(plan.code).toContain("canvas:document.createElement('canvas')");
  expect(plan.code).toContain("document.querySelector('#menu')");
  expect(plan.code).toContain("await __asNativeContext.rendering.orbit(eye,output.domElement)");
  expect(plan.imports).not.toContain('OrbitControls');
  const nested=analyzeThreeEntry(text+'function second(){return new Orbit(eye,output.domElement);}','main.js');
  expect(nested.imports).toContain('OrbitControls');
});
it('does not guess among multiple scenes, replace explicit exports or adapt additional render passes',()=>{
  for(const extra of ['const b=new S();','export function createProject(){}','output.render(world,other);']){
    const plan=analyzeThreeEntry(source+extra,'main.js');
    expect(plan.adapted).toBe(false);
    expect(()=>generateThreeFactory(plan)).toThrow('THREE_ENTRY_UNSUPPORTED');
  }
});
