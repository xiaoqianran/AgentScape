import {encodeResource} from '../../../application/native-scene/ProjectSize.js';

const media={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',
  avif:'image/avif',mp3:'audio/mpeg',ogg:'audio/ogg',wav:'audio/wav',mp4:'video/mp4',
  webm:'video/webm',glb:'model/gltf-binary',hdr:'application/octet-stream',ktx2:'image/ktx2'};
const limit=32*1024*1024;

// Static references only. A report never initiates a download.
function references(project){
  const result=[];
  for(const [path,source] of Object.entries({[project.entry]:project.source,...project.files})){
    if(path!==project.entry&&(!/\.(m?js|ts)$/.test(path)||path.startsWith('agentscape-libs/')))continue;
    const pattern=/(?:<(?:img|video|audio|source)\b[^<>]*?\s+src\s*=\s*|\.load(?:Async)?\(\s*)(["'])(https:\/\/[^"'\s<>]+)\1/gi;
    for(const match of source.matchAll(pattern)){
      const url=match[2];
      if(url.length>1024||/[?#\\]/.test(url))continue;
      let address;
      try{address=new URL(url);}catch{continue;}
      const ext=address.pathname.split('.').pop().toLowerCase();
      if(!Object.hasOwn(media,ext)||address.username||address.password||address.port||
        !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(address.hostname)||/\.(?:local|internal|localhost)$/.test(address.hostname))continue;
      result.push({path,url,ext,start:match.index+match[0].length-url.length-1});
      if(result.length>=256)return result;
    }
  }
  return result;
}
export const pageDependencies=project=>[...new Set(references(project).map(item=>item.url))].slice(0,32);

export async function localizePageAsset(project,url){
  const matches=references(project).filter(item=>item.url===url);
  if(!matches.length)throw Error('未找到可本地化的静态资源');
  const response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
    signal:AbortSignal.timeout(30000)});
  const {ext}=matches[0],mime=media[ext];
  const type=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if(!response.ok||!response.body||type!==mime&&type!=='application/octet-stream')
    throw Error('资源下载失败或类型与后缀不符');
  const reader=response.body.getReader(),parts=[];
  let size=0;
  for(;;){
    const {value,done}=await reader.read();
    if(done)break;
    size+=value.byteLength;
    if(size>limit){await reader.cancel();throw Error('单次下载上限为 32 MiB');}
    parts.push(value);
  }
  if(!size)throw Error('资源内容为空');
  const bytes=new Uint8Array(await new Blob(parts).arrayBuffer());
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  const file='assets/'+Array.from(hash.subarray(0,16),n=>n.toString(16).padStart(2,'0')).join('')+'.'+ext;
  const path=project.entry.replace(/[^/]+$/,'')+file;
  const operations=[],base64=encodeResource(bytes);
  const existing=project.resources?.[path];
  if(!existing)operations.push({kind:'resource',action:'add',path,mime,base64});
  else if(existing.mime!==mime||existing.base64!==base64)throw Error('资源路径已被占用');
  const edits=new Map();
  for(const item of matches.reverse()){
    const text=edits.get(item.path)??(item.path===project.entry?project.source:project.files[item.path]);
    edits.set(item.path,text.slice(0,item.start)+'./'+file+text.slice(item.start+url.length));
  }
  for(const [path,content] of edits)operations.push({kind:'file',action:'write',path,content});
  return operations;
}
