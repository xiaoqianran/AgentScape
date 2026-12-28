import {sourceBytes as maxBytes, encodeResource as encode, decodeResource as decode} from '../../../application/native-scene/ProjectSize.js';
import { assertCodeFilePath, projectFileEntries } from '../../../application/native-scene/CodeProjectModules.js';

const manifestPath = 'agentscape.project';
const maxEntries = 4096;
const sourcePattern = /\.(js|mjs|ts|json|glsl|vert|frag|wgsl|txt)$/;
const scriptPattern = /\.(js|mjs|ts)$/;
const mimeTypes = {
  png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', webp:'image/webp', gif:'image/gif',
  svg:'image/svg+xml', avif:'image/avif', hdr:'image/vnd.radiance', glb:'model/gltf-binary',
  gltf:'model/gltf+json', mp3:'audio/mpeg', wav:'audio/wav', ogg:'audio/ogg', mp4:'video/mp4',
  webm:'video/webm', ktx2:'image/ktx2', woff2:'font/woff2', css:'text/css', html:'text/html'
};
const fail = (code,path='') => Object.assign(new Error(code+(path?': '+path:'')),{code});

function assertPath(path) {
  if(typeof path!=='string'||path.length>180||
    !/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(path)||
    path.split('/').some(part=>part==='.'||part==='..'||part==='__proto__'||part==='constructor'||part==='prototype'))
    throw fail('PROJECT_FILE_PATH_INVALID',path);
  return path;
}
const excluded = path => path.split('/').some(part=>part.startsWith('.')||part==='node_modules');
function uniquePaths(entries) {
  const seen=new Set();
  if(entries.length>maxEntries)throw fail('PROJECT_FILE_COUNT_LIMIT');
  for(const {path} of entries){
    assertPath(path);
    const key=path.toLowerCase();
    if(seen.has(key))throw fail('PROJECT_FILE_DUPLICATE',path);
    seen.add(key);
  }
  for(const key of seen){
    const parts=key.split('/');
    while(parts.length>1){parts.pop();if(seen.has(parts.join('/')))throw fail('PROJECT_FILE_PATH_CONFLICT',key);}
  }
}
function checkSize(entries) {
  let total=0;
  for(const {file} of entries){
    if(!Number.isSafeInteger(file.size)||file.size<0)throw fail('PROJECT_FILE_SIZE_INVALID');
    total+=file.size;
    if(total>maxBytes)throw fail('CODE_PROJECT_LIMIT');
  }
}
async function readResource(path,file,mime) {
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(bytes.length!==file.size)throw fail('PROJECT_FILE_SIZE_INVALID',path);
  return {mime:mime||file.type||mimeTypes[path.split('.').at(-1).toLowerCase()]||'application/octet-stream',base64:encode(bytes)};
}
export async function importGlbScene(file){
  checkSize([{file}]);
  const {createGlbProject}=await import('./GlbProject.js');
  return createGlbProject(await readResource('scene.glb',file,'model/gltf-binary'),file.name.replace(/\.glb$/i,''));
}
function folderEntries(inputs) {
  const root=inputs[0]?.webkitRelativePath?.split('/')[0];
  if(!root)throw fail('PROJECT_FOLDER_EMPTY');
  return inputs.map(file=>{
    const [first,...parts]=file.webkitRelativePath.split('/');
    if(first!==root||!parts.length)throw fail('PROJECT_FOLDER_INVALID');
    return {path:parts.join('/'),file};
  });
}

export async function exportSourceFolder(project) {
  const { zipSync, strToU8 } = await import('three/addons/libs/fflate.module.js');
  const { source, files, resources={}, integrity, ...metadata } = project;
  const sourceEntries=Object.entries(projectFileEntries(project));
  const resourceEntries=Object.entries(resources);
  for(const [path] of [...sourceEntries,...resourceEntries])if(excluded(path))throw fail('PROJECT_FILE_EXCLUDED',path);
  uniquePaths([...sourceEntries,...resourceEntries,[manifestPath]].map(([path])=>({path})));
  const entries=Object.fromEntries(sourceEntries.map(([path,content])=>[assertCodeFilePath(path),strToU8(content)]));
  for(const [path,item] of resourceEntries)entries[path]=decode(item.base64);
  entries[manifestPath]=strToU8(JSON.stringify({...metadata,resourceFiles:Object.fromEntries(resourceEntries.map(([path,item])=>[path,item.mime]))},null,2));
  checkSize(Object.values(entries).map(bytes=>({file:{size:bytes.length}})));
  const zip=zipSync(entries,{level:0});
  if(zip.length>maxBytes)throw fail('CODE_PROJECT_LIMIT');
  return zip;
}

async function importEntries(entries,name) {
  // Ignore dependency installs and dotfiles, but retain all other source/resource bytes.
  entries=entries.filter(({path})=>!excluded(path));
  uniquePaths(entries);checkSize(entries);
  const paths=new Map(entries.map(({path,file})=>[path,file]));
  const manifest=paths.get(manifestPath);
  const example=paths.get('world.example.json');
  const metadata=manifest?JSON.parse(await manifest.text()):{};
  const info=!manifest&&example?JSON.parse(await example.text()):{};
  const {resourceFiles={},resources:legacyResources={},...meta}=metadata;
  if(!resourceFiles||typeof resourceFiles!=='object'||Array.isArray(resourceFiles)||
    !legacyResources||typeof legacyResources!=='object'||Array.isArray(legacyResources))
    throw fail('PROJECT_RESOURCE_INVALID');
  const resources=Object.fromEntries(Object.entries(legacyResources));
  for(const [path,item] of Object.entries(resources)){
    assertPath(path);
    if(!item||typeof item.mime!=='string'||!item.mime||item.mime.length>120)throw fail('PROJECT_RESOURCE_INVALID',path);
    decode(item.base64);
  }
  const files=Object.create(null);
  for(const [path,mime] of Object.entries(resourceFiles)){
    assertPath(path);
    if(path===manifestPath||typeof mime!=='string'||!mime||mime.length>120||!paths.has(path)||Object.hasOwn(resources,path))
      throw fail('PROJECT_RESOURCE_INVALID',path);
  }
  for(const [path,file] of paths){
    if(path===manifestPath||(!manifest&&path==='world.example.json'))continue;
    if((sourcePattern.test(path)||manifest&&/\.(html|css)$/.test(path))&&!Object.hasOwn(resourceFiles,path)){
      files[assertCodeFilePath(path)]=await file.text();
    }else{
      if(Object.hasOwn(resources,path))throw fail('PROJECT_FILE_DUPLICATE',path);
      resources[path]=await readResource(path,file,resourceFiles[path]);
    }
  }
  uniquePaths([...Object.keys(files),...Object.keys(resources),manifestPath].map(path=>({path})));
  const scripts=Object.keys(files).filter(path=>scriptPattern.test(path));
  const reserved=new Set([...paths.keys()].map(path=>path.toLowerCase()));
  const adapterPath=path=>path.replace(/[^/]+$/,path.endsWith('.ts')?'agentscape-entry.ts':'agentscape-entry.js');
  let nativePlan;
  let entry=meta.entry||info.entry||['main.js','main.ts','world.js','world.ts','index.js','index.ts','src/main.js','src/main.ts','src/index.js','src/index.ts'].find(path=>Object.hasOwn(files,path))
    ||(scripts.length===1?scripts[0]:undefined);
  if(!manifest&&!example&&!files[entry]?.includes('createProject')){
    const pages=Object.keys(resources).filter(path=>path.endsWith('.html'));
    const roots=pages.filter(path=>!path.includes('/'));
    const page=resources['index.html']?'index.html':roots.length===1?roots[0]:pages.length===1?pages[0]:null;
    if(page){
      const html=new TextDecoder().decode(decode(resources[page].base64));
      const documentPage=/<!doctype|<html\b|<body\b|<script\s*>|<canvas\b/i.test(html);
      const needsDom=/<(?:canvas|button|input|style|link|textarea|select|div)\b|<script\s*>/i.test(html);
      // A Vite shell may supply a stylesheet or the renderer's canvas.
      // Only bypass document mode if the declared module can be adapted.
      const markup=html.replace(/<!--[\s\S]*?-->/g,'');
      const scripts=[...markup.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
        .filter(match=>!/^\s*type\s*=\s*["']importmap["']\s*$/i.test(match[1]));
      const attrs=scripts.length===1?scripts[0][1]:'';
      const src=attrs.match(/\ssrc\s*=\s*["']([^"']+)["']/i)?.[1];
      if(page==='index.html'&&/\stype\s*=\s*["']module["']/i.test(attrs)&&
        !/<(?!html\b|head\b|body\b|meta\b|title\b|link\b|canvas\b|script\b)[a-z]/i.test(markup)&&
        (markup.match(/<canvas\b/gi)||[]).length<=1){
        const candidate=src?src.replace(/^\.?\//,''):'inline-module.js';
        const code=src?Object.hasOwn(files,candidate)&&files[candidate]:
          /^\s*type\s*=\s*["']module["']\s*$/i.test(attrs)&&!reserved.has(candidate)&&scripts[0][2];
        if(code&&scriptPattern.test(candidate)&&!reserved.has(adapterPath(candidate).toLowerCase())){
          const {analyzeThreeEntry}=await import('../../shared/ThreeSourceAdapter.js');
          nativePlan=analyzeThreeEntry(code,candidate,resources);
          if(nativePlan.adapted){
            entry=candidate;
            if(!src)files[entry]=code;
          }
        }
      }
      if(!nativePlan?.adapted&&((paths.size===1&&!/<script\b/i.test(html))||documentPage&&
        (!entry||needsDom||!/<script\b[^>]*type\s*=\s*["']module["']/i.test(html)))){
        entry=page;
        for(const path of Object.keys(resources).filter(p=>p===page||p.endsWith('.css'))){
          files[path]=new TextDecoder().decode(decode(resources[path].base64));
          delete resources[path];
        }
      }
    }
  }
  if(!entry&&!manifest&&!example&&paths.size===1&&/\.glb$/i.test(paths.keys().next().value)){
    const {createGlbProject}=await import('./GlbProject.js');
    return createGlbProject(resources[paths.keys().next().value],name);
  }
  if(!entry&&!manifest&&!example){
    const htmlPaths=Object.keys(resources).filter(path=>/\.html$/i.test(path));
    const page=resources['index.html']?'index.html':htmlPaths.length===1?htmlPaths[0]:null;
    if(page){
      const html=new TextDecoder().decode(decode(resources[page].base64));
      const modules=[...html.replace(/<!--[\s\S]*?-->/g,'').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
        .filter(m=>/(?:^|\s)type\s*=\s*["']module["']/i.test(m[1]));
      const src=modules.length===1?modules[0][1].match(/(?:^|\s)src\s*=\s*["']([^"']+)["']/i)?.[1]:null;
      if(src){
        const candidate=src.startsWith('/')?src.slice(1):page.replace(/[^/]+$/,'')+src.replace(/^\.\//,'');
        if(Object.hasOwn(files,candidate)&&scriptPattern.test(candidate))entry=candidate;
      }else if(modules.length===1&&/^\s*type\s*=\s*["']module["']\s*$/i.test(modules[0][1])){
        const inline=page.replace(/[^/]+$/,'inline-module.js');
        if(!reserved.has(inline.toLowerCase())){
          entry=inline;files[entry]=modules[0][2];
        }
      }
    }
  }
  if(!entry||!Object.hasOwn(files,entry)||(!scriptPattern.test(entry)&&!entry.endsWith(".html")))throw fail('PROJECT_ENTRY_NOT_FOUND');
  if(!manifest&&!example&&scriptPattern.test(entry)&&!files[entry].includes('createProject')){
    const {analyzeThreeEntry,generateThreeFactory}=await import('../../shared/ThreeSourceAdapter.js');
    const plan=nativePlan?.adapted?nativePlan:analyzeThreeEntry(files[entry],entry,resources);
    if(plan.adapted){
      const adapter=adapterPath(entry);
      if(!reserved.has(adapter.toLowerCase())){
        files[adapter]=generateThreeFactory(plan);
        entry=adapter;
      }
    }
  }
  // A module that owns DOM events or multiple render passes can still run
  // inside its original document when no native adapter could be generated.
  if(!manifest&&!example&&resources['index.html']&&!files[entry].includes('createProject')){
    const html=new TextDecoder().decode(decode(resources['index.html'].base64));
    if(/<script\b/i.test(html)){
      entry='index.html';
      files[entry]=html;
      delete resources[entry];
    }
  }
  const source=files[entry];delete files[entry];
  const {parseCodeProject}=await import('../../../application/native-scene/CodeProject.js');
  return parseCodeProject({schema:'agentscape.code-project',schemaVersion:1,id:'world_'+crypto.randomUUID().replaceAll('-',''),
    name:info.name||name,...meta,
    ...(manifest&&!meta.entry&&!Object.keys(files).length&&entry==='main.js'?{}:{entry,files}),source,resources});
}

export async function importSourceFolder(inputs) {
  return importEntries(folderEntries(inputs),inputs[0].webkitRelativePath.split('/')[0]);
}

export async function importSourceZip(input) {
  if(!(input instanceof Uint8Array)&&(!Number.isSafeInteger(input.size)||input.size<0||input.size>maxBytes))throw fail('CODE_PROJECT_LIMIT');
  const bytes=input instanceof Uint8Array?input:new Uint8Array(await input.arrayBuffer());
  if(bytes.length>maxBytes)throw fail('CODE_PROJECT_LIMIT');
  const {unzipSync,FlateErrorCode}=await import('three/addons/libs/fflate.module.js');
  // Check ZIP central-directory sizes before allocating output buffers.
  const declared=new Map();const seen=new Set();let total=0,count=0;
  let archive;
  try { archive=unzipSync(bytes,{filter:({name,originalSize})=>{
    if(++count>maxEntries)throw fail('PROJECT_FILE_COUNT_LIMIT');
    const directory=name.endsWith('/');
    const path=directory?name.slice(0,-1):name;
    assertPath(path);
    const key=path.toLowerCase();
    if(seen.has(key))throw fail('PROJECT_FILE_DUPLICATE',path);
    seen.add(key);
    if(!Number.isSafeInteger(originalSize)||originalSize<0||(total+=originalSize)>maxBytes)throw fail('CODE_PROJECT_LIMIT');
    if(directory||excluded(path))return false;
    declared.set(path,originalSize);
    return true;
  }}); } catch(error) {
    // r188 checks local/central ZIP metadata consistency before the size filter.
    if(error?.code===FlateErrorCode.InvalidZipData) throw fail('PROJECT_ARCHIVE_INVALID');
    throw error;
  }
  const entries=Object.entries(archive).map(([path,data])=>{
    if(declared.get(path)!==data.length)throw fail('PROJECT_FILE_SIZE_INVALID',path);
    return {path,file:{size:data.length,text:async()=>new TextDecoder('utf-8',{fatal:true}).decode(data),arrayBuffer:async()=>data}};
  });
  // Accept a single wrapper directory, commonly produced by ZIP tools.
  const root=entries[0]?.path.split('/')[0];
  const wrapped=root&&entries.every(({path})=>path.startsWith(root+'/'));
  return importEntries(wrapped?entries.map(({path,file})=>({path:path.slice(root.length+1),file})):entries,
    wrapped?root:input.name?.replace(/\.zip$/i,'')||'Imported project');
}

export async function sourceImportOperations(entries,project) {
  const inputs=entries.filter(({path})=>!excluded(path)&&path!==manifestPath&&path!=='world.example.json');
  if(!inputs.length)throw fail('PROJECT_FOLDER_EMPTY');
  if(inputs.length>32)throw fail('PROJECT_BATCH_OPERATIONS_INVALID');
  uniquePaths([...inputs,...Object.keys(projectFileEntries(project)).map(path=>({path})),...Object.keys(project.resources||{}).map(path=>({path}))]);
  checkSize(inputs);
  return Promise.all(inputs.map(async({path,file})=>sourcePattern.test(path)?
    {kind:'file',action:'create',path:assertCodeFilePath(path),content:await file.text()}:
    {kind:'resource',action:'add',path,...await readResource(path,file)}));
}
