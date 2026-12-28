import {instrumentPageModule} from './WebPageSource.js';
import {installPageObserver,pageSceneBridge} from './WebPageSceneBridge.js';
import {pageProfiles} from './library-cache/pages.js';
import {libraries as currentLibraries,legacyLibraries} from './library-cache/index.js';
import { init, parse } from 'es-module-lexer';

// Keep the original document and its import map in an opaque, script-only frame.
// Relative imports resolve within the project, never against the Studio origin.
export async function createWebPage(project, {THREE,container,onDispose,state}) {
  if (!container) throw Error('HTML_BROWSER_REQUIRED');
  await init;
  const doc=new DOMParser().parseFromString(project.source,'text/html');
  const files=project.files||{}, resources=project.resources||{};
  const root='https://project.invalid/';
  function local(from,value) {
    if (!value || /^(?:[a-z]+:|\/\/|#)/i.test(value)) return null;
    const path=decodeURIComponent(new URL(value,root+from).pathname.slice(1));
    return Object.hasOwn(files,path)||Object.hasOwn(resources,path)?path:null;
  }
  const asset=path=>'data:'+resources[path].mime+';base64,'+resources[path].base64;
  const data=(mime,text)=>'data:'+mime+';charset=utf-8,'+encodeURIComponent(text).replaceAll("'",'%27');
  const requested=new Set(),bindings=[];
  const links=new Map(),active=new Set();
  async function moduleText(path,text) {
    if (active.has(path)) throw Error('HTML_MODULE_CYCLE: '+path);
    active.add(path);
    const inline=path===project.entry;
    // DOMParser normalizes CRLF in inline scripts. Keep offsets in the original file.
    if(inline&&project.source.includes('\r\n')&&!project.source.includes(text)){
      const raw=text.replaceAll('\n','\r\n');
      if(project.source.includes(raw))text=raw;
    }
    const offset=inline?project.source.indexOf(text):0;
    if(!inline||offset===project.source.lastIndexOf(text))
      text=await instrumentPageModule(text,path,offset,bindings);
    if (path.endsWith('.ts')) text=(await import('sucrase')).transform(text,{transforms:['typescript']}).code;
    for (const token of [...parse(text)[0]].reverse()) {
      if(token.n?.startsWith('three/')||token.n==='three'||token.n==='postprocessing')requested.add(token.n);
      if(!token.n || !/^(?:\.\.?\/|\/)/.test(token.n))continue;
      const dep=local(path,token.n);
      if(!dep) throw Error('HTML_MODULE_NOT_FOUND: '+token.n);
      if(!links.has(dep)) links.set(dep,resources[dep]?asset(dep):data('text/javascript',await moduleText(dep,files[dep])));
      const url=links.get(dep);
      text=text.slice(0,token.s)+(token.d>=0?JSON.stringify(url):url)+text.slice(token.e);
    }
    active.delete(path);
    text=text.replace(/(\.load(?:Async)?\(\s*)(['"])([^'"\n]+)\2/g,(whole,start,quote,url)=>{
      const resource=local(project.entry,url);
      return resource&&resources[resource]?start+JSON.stringify(asset(resource)):whole;
    });
    return text;
  }
  for(const node of doc.querySelectorAll('script')) {
    const path=local(project.entry,node.getAttribute('src'));
    const module=node.type==='module';
    if(path) node.src=resources[path]?asset(path):data('text/javascript',module?await moduleText(path,files[path]):files[path]);
    else if(module&&!node.hasAttribute('src')) node.textContent=await moduleText(project.entry,node.textContent);
  }
  for(const node of doc.querySelectorAll('img[src],audio[src],video[src],source[src],link[href]')) {
    const prop=node.tagName==='LINK'?'href':'src';
    const path=local(project.entry,node.getAttribute(prop));
    if(path) node.setAttribute(prop,resources[path]?asset(path):data('text/css',files[path]));
  }
  const map=doc.querySelector('script[type="importmap"]')||doc.createElement('script');
  const config=JSON.parse(map.textContent.trim()||'{}');
  const imports=config.imports??={};
  for(const [name,url] of Object.entries(imports)){
    const path=local(project.entry,url);
    if(path&&files[path])imports[name]=data('text/javascript',await moduleText(path,files[path]));
  }
  // HTML pages can run a complete legacy profile independently of their native mirror.
  const legacy=requested.has('postprocessing')&&!Object.hasOwn(imports,'postprocessing');
  if(legacy&&Object.keys(imports).some(name=>(name==='three'||name.startsWith('three/'))&&!/^(?:\.\.\/build\/three\.\w+\.js|\.\/jsm\/)$/.test(imports[name])))throw Error('HTML_LEGACY_PROFILE_CONFLICT: postprocessing requires the complete built-in r187 Three profile');
  const pageBuilds=pageProfiles[legacy?'r187':'current'];
  const libraries=legacy?legacyLibraries:currentLibraries;
  for(const name of requested){
    // Explicit remote pins and custom providers take priority over built-ins.
    const prefix=Object.keys(imports).filter(p=>p.endsWith('/')&&name.startsWith(p)).sort((a,b)=>b.length-a.length)[0];
    const target=imports[name]||imports[prefix];
    if(target&&!/^(?:\.\.\/build\/three\.\w+\.js|\.\/jsm\/)$/.test(target))continue;
    const canonical=name.replace(/^three\/examples\/jsm\//,'three/addons/');
    if(Object.hasOwn(pageBuilds,name)){
      imports[name]=data('text/javascript',await pageBuilds[name]());
      requested.add('agentscape/three-core');
      if(name==='three/webgpu')requested.add('three/tsl');
    }else if(Object.hasOwn(libraries,canonical)){
      imports[name]=data('text/javascript',await libraries[canonical].load());
      requested.add('three');
    }
  }
  if(requested.size||map.isConnected){
    map.type='importmap';
    map.textContent=JSON.stringify(config).replaceAll('<','\\u003c');
    doc.head.prepend(map);
  }
  const frame=document.createElement('iframe');
  installPageObserver(doc,requested,imports);
  const mirror=pageSceneBridge(THREE,frame,onDispose,bindings);
  frame.title=project.name;
  frame.setAttribute('sandbox','allow-scripts');
  frame.referrerPolicy='no-referrer';
  frame.style.cssText='width:100%;height:100%;border:0;display:block';
  const base=doc.createElement('base');
  base.href=root;
  if(!doc.querySelector('base'))doc.head.prepend(base);
  // Only restore simple named form fields. No access to parent storage or DOM.
  const values=new Map(Array.isArray(state?.fields)?state.fields:[]);
  const bridge=doc.createElement('script');
  bridge.textContent=`addEventListener('error',e=>{
    const message=e.message||(e.target?.tagName==='SCRIPT'?'脚本加载失败 '+e.target.src:'');
    if(message)parent.postMessage({pageError:String(message).slice(0,300)},'*');
  },true);
  addEventListener('unhandledrejection',e=>parent.postMessage({pageError:String(e.reason).slice(0,300)},'*'));
  addEventListener('DOMContentLoaded',()=>{
    const fields=[...document.querySelectorAll('input[id],select[id],textarea[id]')].filter(x=>!['password','file','hidden'].includes(x.type));
    for(const el of fields)el.addEventListener('input',()=>parent.postMessage({field:el.id,value:el.type==='checkbox'?el.checked:el.value},'*'));
    for(const [id,v] of ${JSON.stringify([...values]).replaceAll('<','\\u003c')}){const el=fields.find(x=>x.id===id);if(!el)continue;
        if(el.type==='checkbox')el.checked=v;else el.value=v;
        el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}
  })`;
  doc.head.prepend(bridge);
  const warning=document.createElement('button');
  warning.type='button';
  warning.style.cssText='position:absolute;inset:8px 8px auto;z-index:2;background:#441c21;color:white;overflow-wrap:anywhere;padding:8px';
  warning.onclick=()=>warning.remove();
  const receive=e=>{
    if(!frame.contentWindow||e.source!==frame.contentWindow)return;
    const {field,value,pageError,pageScene}=e.data||{};
    if(pageScene)mirror.receive(pageScene);
    if(e.data?.pageSceneLimit===true)mirror.receiveSceneLimit();
    if(e.data?.pageViewport)mirror.receiveViewport(e.data.pageViewport);
    if(e.data?.pagePick)mirror.pick(e.data.pagePick);
    if(typeof pageError==='string'){
      warning.textContent='网页运行错误 · '+pageError.slice(0,300)+' （点击关闭）';
      container.appendChild(warning);
    }
    if(typeof field==='string'&&field.length<=128&&(values.has(field)||values.size<256)&&
      (typeof value==='boolean'||typeof value==='string'&&value.length<=4096))values.set(field,value);
  };
  window.addEventListener('message',receive);
  onDispose(()=>{window.removeEventListener('message',receive);warning.remove();frame.remove()});
  frame.srcdoc='<!doctype html>'+doc.documentElement.outerHTML;
  container.style.position='relative';
  container.appendChild(frame);
  return {scene:mirror.scene,setup:mirror.setup,update:mirror.update,camera:new THREE.PerspectiveCamera(),renderer:{pageBindings:mirror.bindings,pageViewport:mirror.viewport,pageDiscovery:mirror.discovery,render(){},extensions:{has:()=>false}},
    serialize:()=>({fields:[...values]})};
}
