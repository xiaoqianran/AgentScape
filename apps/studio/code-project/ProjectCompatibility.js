import {pageDependencies} from './PageDependencies.js';
import {REVISION} from 'three';
import {isProjectLibrary} from '../../../application/native-scene/ProjectLibraries.js';
import {projectFileEntries} from '../../../application/native-scene/CodeProjectModules.js';

const adapterPath=project=>project.source.match(/^\/\/ AgentScape adapter for "([\w./-]+)"\r?\n/)?.[1];
const write=(path,content)=>({kind:'file',action:'write',path,content});
const core=new Set(['three','three/webgpu','three/tsl']);
function replacement(name){
  const alias=name.replace(/^three\/examples\/jsm\//,'three/addons/');
  if(isProjectLibrary(alias))return alias;
  if(alias.startsWith('three/addons/')&&isProjectLibrary(alias+'.js'))return alias+'.js';
  return name;
}
function sources(project){
  return Object.entries(projectFileEntries(project)).filter(([path])=>
    path!== (adapterPath(project)?project.entry:null)&&!path.startsWith('agentscape-libs/')&&/\.(html|m?js|ts)$/.test(path));
}
export function projectCompatibility(project){
  const html=project.entry?.endsWith('.html'), native=adapterPath(project);
  const mode=html?'html':native?'adapter':project.source.includes('createProject')?'factory':'unadapted';
  const issues=[],modules=new Set();
  let repairable=false;
  if(mode==='unadapted')issues.push('未识别 createProject 入口，请提供完整 HTML 或适配场景生命周期');
  for(const [path,text] of sources(project)){
    if(html&&path!==project.entry&&!project.source.includes(path.split('/').pop()))continue;
    if(/https?:\/\//.test(text))issues.push(path+' 含外部网址，请检查离线可用性');
    for(const [,name] of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g)){
      modules.add(name);
      if(name==='postprocessing'&&!html&&REVISION!=='187')issues.push(path+' 使用 r187 专属库 postprocessing；请用 npm run dev -- --mode three-r187 --port 5175 打开完整兼容宿主。');
      if(html||/^[./]|^\w+:/.test(name))continue;
      if(replacement(name)!==name)repairable=true;
      else if(!core.has(name)&&!isProjectLibrary(name))issues.push(path+' 未收录模块 '+name);
    }
  }
  if(!html&&REVISION!=='187'&&Object.values(project.files||{}).some(text=>/^\/\/ AgentScape three\/addons\/[^\n]+ 0\.187\.0 sha256:/.test(text)))issues.push('项目含 r187 原始模块快照；旧项目可通过 r187 宿主打开，无需覆盖快照。');
  const gpu=modules.has('three/webgpu')||modules.has('three/tsl');
  if(gpu&&!globalThis.navigator?.gpu)issues.push('当前环境未暴露 WebGPU，需检查渲染器回退能力');
  if(html)issues.push('运行后可在对象面板查看已发现的 Three.js 对象。其他裸模块名需要 import map');
  return {mode,native,assets:html?pageDependencies(project):[],modules:[...modules].slice(0,100),gpu,repairable,issues:issues.slice(0,50)};
}

export async function repairOperations(project){
  if(project.entry?.endsWith('.html'))return [];
  const {init,parse}=await import('es-module-lexer');
  await init;
  const operations=[];
  for(const [path,text] of sources(project)){
    let content=text;
    for(const item of [...parse(text)[0]].reverse()){
      if(!item.n)continue;
      const name=replacement(item.n);
      if(name!==item.n)content=content.slice(0,item.s)+(item.d>=0?JSON.stringify(name):name)+content.slice(item.e);
    }
    if(content!==text)operations.push(write(path,content));
  }
  return operations;
}

export async function visualOperations(project,snapshot,bindings){
  if(project.entry?.endsWith('.html')){
    const {pageVisualOperations}=await import('../../../application/native-scene/WebPageSource.js');
    return pageVisualOperations(project,snapshot,bindings);
  }
  const path=adapterPath(project), source=project.files?.[path];
  if(!source||!snapshot?.overrides)return [];
  const {analyzeThreeEntry,generateThreeFactory}=await import('../../shared/ThreeSourceAdapter.js');
  const plan=analyzeThreeEntry(source,path,project.resources);
  if(!plan.adapted||generateThreeFactory(plan)!==project.source)throw Error('PROJECT_NATIVE_ADAPTER_CONFLICT');
  let content=source;
  for(const {variable} of plan.objects){
    const id='source_'+variable;
    const changes=snapshot.overrides[id];
    if(!changes||!/^[a-zA-Z_]\w{0,55}$/.test(variable))continue;
    for(const key of ['position','quaternion','scale','visible']){
      if(!Object.hasOwn(changes,key))continue;
      const value=JSON.stringify(changes[key]);
      const prefix='// AgentScape '+id+'.'+key+'\n';
      const line=';'+variable+'.'+key+(key==='visible'?'='+value:'.fromArray('+value+')')+';';
      const at=content.indexOf(prefix);
      if(at<0)content+='\n'+prefix+line+'\n';
      else {
        const start=at+prefix.length,end=content.indexOf('\n',start);
        const previous=content.slice(start,end);
        const target=';'+variable+'.'+key;
        const generated=key==='visible'?/^=(true|false);$/:/^\.fromArray\(\[[-+\d.,e]+\]\);$/;
        if(end<0||content.lastIndexOf(prefix)!==at||!previous.startsWith(target)||
          !generated.test(previous.slice(target.length)))throw Error('PROJECT_NATIVE_WRITE_CONFLICT');
        content=content.slice(0,start)+line+content.slice(end);
      }
    }
  }
  return content===source?[]:[write(path,content)];
}
