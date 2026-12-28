import { describe, expect, it } from 'vitest';
import { REVISION } from 'three';
import { unzipSync, strFromU8 } from 'three/addons/libs/fflate.module.js';
import { importSourceFolder, importSourceZip, exportSourceFolder, sourceImportOperations } from '../../apps/studio/code-project/SourceFolder.js';
import { openCodeProject } from '../../application/native-scene/CodeProject.js';

const folder = files => Object.entries(files).map(([path, content]) => ({
  webkitRelativePath:'demo/'+path, size:new TextEncoder().encode(content).length, text:async()=>content
}));

describe('Studio editable source directory',()=>{
  it.runIf(process.env.AGENTSCAPE_LARGE_PROJECT==='1')('reopens an edited 180 MiB binary project after export',async()=>{
    const main='export function createProject() {return {}}';
    const size=180*1024*1024;
    const input=await importSourceFolder([...folder({'main.js':main}),{
      webkitRelativePath:'demo/terrain.bin',size,arrayBuffer:async()=>new ArrayBuffer(size)
    }]);
    input.source+='\n// edited';
    const zip=await exportSourceFolder(input);
    expect(zip.length).toBeGreaterThan(size);
    const output=await importSourceZip(zip);
    expect(output.source).toBe(input.source);
    expect(output.resources['terrain.bin'].base64.length).toBe(size/3*4);
  },120000);
  it('round-trips edited TS, JSON and shader files through a running project',async()=>{
    const project=await importSourceFolder(folder({
      'main.ts':`import { Scene, PerspectiveCamera } from 'three';
import {angle} from './src/door';
import glsl from './effects/door.frag';
import wgsl from './effects/door.wgsl';
export function createProject() {
  return {scene:new Scene(),camera:new PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}},
    setup({scene}) { scene.registerEntity({id:'door',read:()=>({angle,glsl,wgsl})}); }};
}`,
      'src/door.ts':"import config from '../config.json'; export const angle:number = config.angle;",
      'config.json':'{"angle":83}',
      'effects/door.frag':'void main(){gl_FragColor=vec4(1.0);}',
      'effects/door.wgsl':'const brightness:f32 = 1.0;'
    }));
    project.files['src/door.ts']=project.files['src/door.ts'].replace('config.angle','config.angle - 38');
    const zip=unzipSync(await exportSourceFolder(project));
    const reopened=await importSourceFolder(folder(Object.fromEntries(Object.entries(zip).map(([p,b])=>[p,strFromU8(b)]))));
    expect(reopened.files).toEqual(project.files);
    const session=await openCodeProject({project:reopened,authorized:true,autoStart:false});
    try {
      expect(session.scene.inspect('door').state).toEqual({angle:45,glsl:project.files['effects/door.frag'],wgsl:project.files['effects/door.wgsl']});
      expect((await session.save()).value.source).toBe(project.source);
    } finally {session.close();}
  });
});

// Exercise byte-for-byte resources, ZIP limits, duplicate paths and safe drafts.
describe('source archive and resource admission',()=>{
  const file=(path,bytes,type='')=>{
    const data=typeof bytes==='string'?new TextEncoder().encode(bytes):bytes;
    return {webkitRelativePath:'demo/'+path,name:path.split('/').at(-1),size:data.length,type,
      text:async()=>new TextDecoder().decode(data),arrayBuffer:async()=>data};
  };
  const main='export function createProject() {}';
  it('round-trips binary assets and MIME types as actual ZIP files',async()=>{
    const bytes=new Uint8Array([0,255,128,10,32,0]);
    const project=await importSourceFolder([file('main.js',main),file('assets/stone.png',bytes),file('assets/room.glb',bytes),file('audio/rain.wav',bytes)]);
    expect(project.resources['assets/stone.png']).toEqual({mime:'image/png',base64:'AP+ACiAA'});
    expect(project.resources['assets/room.glb'].mime).toBe('model/gltf-binary');
    const zip=await exportSourceFolder(project);
    expect(unzipSync(zip)['assets/stone.png']).toEqual(bytes);
    const restored=await importSourceZip(zip);
    expect(restored).toEqual(project);
  });
  it('rejects duplicate and case-colliding paths before import',async()=>{
    await expect(importSourceFolder([file('main.js',main),file('main.js','other')])).rejects.toThrow('PROJECT_FILE_DUPLICATE');
    await expect(importSourceFolder([file('main.js',main),file('assets/A.png','x'),file('assets/a.png','y')])).rejects.toThrow('PROJECT_FILE_DUPLICATE');
  });
  it('rejects ZIP traversal and oversized declared output',async()=>{
    const {zipSync,strToU8}=await import('three/addons/libs/fflate.module.js');
    await expect(importSourceZip(zipSync({'../main.js':strToU8(main)}))).rejects.toThrow('PROJECT_FILE_PATH_INVALID');
    const zip=zipSync({'main.js':strToU8(main)});
    const view=new DataView(zip.buffer,zip.byteOffset,zip.byteLength);
    for(let i=0;i<zip.length-46;i++)if(view.getUint32(i,true)===0x02014b50){view.setUint32(i+24,256*1024*1024+1,true);break;}
    // The inconsistent archive is rejected by r188's stricter ZIP parser.
    // Legacy r187 can reject inside the unchanged size filter instead.
    await expect(importSourceZip(zip)).rejects.toThrow(REVISION==='187'?'CODE_PROJECT_LIMIT':'PROJECT_ARCHIVE_INVALID');
  });
  it('rejects an oversized source before reading any bytes and rejects an invalid archive',async()=>{
    let read=false;
    await expect(importSourceZip({size:256*1024*1024+1,arrayBuffer(){read=true;throw Error('must not read')}})).rejects.toThrow('CODE_PROJECT_LIMIT');
    expect(read).toBe(false);
    await expect(importSourceZip(new Uint8Array([1,2,3,4]))).rejects.toThrow('PROJECT_ARCHIVE_INVALID');
  });
  it('supports legacy embedded resources and wrapper directories',async()=>{
    const {zipSync,strToU8}=await import('three/addons/libs/fflate.module.js');
    const manifest={schema:'agentscape.code-project',schemaVersion:1,id:'world_old',name:'old',resources:{'a.png':{mime:'image/png',base64:'AA=='}}};
    const project=await importSourceZip(zipSync({'wrapper/main.js':strToU8(main),'wrapper/agentscape.project':strToU8(JSON.stringify(manifest))}));
    expect(project.id).toBe('world_old');
    expect(project.resources).toEqual(manifest.resources);
  });
  it('builds atomic mixed file/resource operations and refuses existing paths',async()=>{
    const project=await importSourceFolder([file('main.js',main),file('assets/stone.png','x')]);
    const inputs=[{path:'lib/helper.ts',file:file('lib/helper.ts','export const a=1')},{path:'models/room.glb',file:file('models/room.glb',new Uint8Array([1,2]))}];
    expect(await sourceImportOperations(inputs,project)).toEqual([
      {kind:'file',action:'create',path:'lib/helper.ts',content:'export const a=1'},
      {kind:'resource',action:'add',path:'models/room.glb',mime:'model/gltf-binary',base64:'AQI='}
    ]);
    await expect(sourceImportOperations([{path:'assets/STONE.png',file:file('assets/STONE.png','y')}],project)).rejects.toThrow('PROJECT_FILE_DUPLICATE');
  });
  it('ignores dependency installations and hidden files without reading their contents',async()=>{
    const project=await importSourceFolder([file('main.js',main),{...file('.env','secret'),text:async()=>{throw Error('read secret')}},file('node_modules/pkg/index.js','x')]);
    expect(project.files).toEqual({});
    expect(project.resources).toEqual({});
  });
});


describe('native resource URL imports',()=>{
  it('links relative asset imports and lazy ?url imports to one owned Blob URL, released on close',async()=>{
    const project={
      schema:'agentscape.code-project',schemaVersion:1,id:'world_resource_link',name:'Resource link',
      entry:'main.js',
      source:`import {Scene,PerspectiveCamera} from 'three';
import { url, lazy } from './src/assets.js';
export async function createProject(){
  const second=(await lazy()).default;
  if(second!==url)throw Error('DUPLICATE_RESOURCE_URL');
  return {scene:new Scene(),camera:new PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}},
    setup({scene}){scene.registerEntity({id:'asset',read:()=>({url})});}};
}`,
      files:{'src/assets.js':"import url from '../assets/data.bin'; export {url}; export const lazy=()=>import('../assets/data.bin?url');"},
      resources:{'assets/data.bin':{mime:'application/octet-stream',base64:'AP8qgA=='}}
    };
    const session=await openCodeProject({project,authorized:true,autoStart:false});
    let url;
    try{
      url=session.scene.inspect('asset').state.url;
      expect(new Uint8Array(await (await fetch(url)).arrayBuffer())).toEqual(new Uint8Array([0,255,42,128]));
    }finally{session.close();}
    await expect(fetch(url)).rejects.toThrow();
  });
});
