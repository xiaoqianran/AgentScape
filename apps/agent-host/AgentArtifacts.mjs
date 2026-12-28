// Owner-local text only. Keys are virtual names; never translate them to OS paths.
const fail = code => {throw Object.assign(new Error(code), {code});};
export const artifactKeys = {
  'artifact.list':[], 'artifact.read':['path'], 'artifact.write':['path','content'],
  'artifact.delete':['path'], 'artifact.preview':['path','stylePath'], 'artifact.frame':[],
  'artifact.capture':['path','stylePath','publicText'], 'artifact.export':[], 'artifact.import':['snapshot'],
};
export const validPublicText=text=>typeof text==='string'&&text.length>0&&text.length<=512&&text===text.trim()&&
  Buffer.byteLength(text)<=2048&&!/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(text);
function filePath(s) {
  if (typeof s !== 'string' || s.length > 96 || !/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(?:html|css|md|txt|json)$/.test(s))
    fail('ARTIFACT_BAD_PATH');
  return s;
}
const get = (files,path) => files.get(filePath(path)) ?? fail('ARTIFACT_NOT_FOUND');
function put(files,path,content) {
  filePath(path);
  if (typeof content!=='string' || content.length>16384 || Buffer.byteLength(content)>16384 || content.includes('\0'))
    fail('ARTIFACT_BAD_CONTENT');
  const next=new Map(files).set(path,content);
  if (next.size>32 || [...next.values()].reduce((sum,v)=>sum+Buffer.byteLength(v),0)>131072)
    fail('ARTIFACT_QUOTA');
  return next;
}
function exact(obj,keys) {
  return obj && typeof obj==='object' && !Array.isArray(obj) && Object.keys(obj).length===keys.length &&
    keys.every(k=>Object.hasOwn(obj,k));
}
export function unpackArtifactSnapshot(snapshot) {
  if (!exact(snapshot,['version','files']) || snapshot.version!==1 || !Array.isArray(snapshot.files) || snapshot.files.length>32)
    fail('ARTIFACT_BAD_SNAPSHOT');
  let next=new Map();
  for(const f of snapshot.files) {
    if (!exact(f,['path','content']) || next.has(f.path)) fail('ARTIFACT_BAD_SNAPSHOT');
    next=put(next,f.path,f.content);
  }
  return next;
}
export function createArtifacts() {
  let files=new Map();
  return async function dispatch(command,entry) {
    const {action,path}=command;
    switch(action) {
      case 'artifact.list': return {paths:[...files.keys()].sort()};
      case 'artifact.read': return {path,content:get(files,path)};
      case 'artifact.export': return {version:1,files:[...files.keys()].sort().map(path=>({path,content:files.get(path)}))};
      case 'artifact.import': files=unpackArtifactSnapshot(command.snapshot);break;
      case 'artifact.write': files=put(files,path,command.content);break;
      case 'artifact.delete': get(files,path);files.delete(path);break;
      case 'artifact.capture': // trusted host only: one dispatch pins source and frame together
      case 'artifact.preview': {
        if(action==='artifact.preview')entry.previewReady=false;
        const html=get(files,path),style=command.stylePath===undefined?'':get(files,command.stylePath);
        if (!path.endsWith('.html') || (command.stylePath!==undefined && !command.stylePath.endsWith('.css')))
          fail('ARTIFACT_BAD_PATH');
        if(action==='artifact.capture') {
          const files=[{path,content:html}];
          if(command.stylePath!==undefined)files.push({path:command.stylePath,content:style});
          if(command.publicText!==undefined&&!validPublicText(command.publicText))fail('ARTIFACT_BAD_PUBLIC_TEXT');
          return {files,frame:await entry.resource.controls.capture(html,style,...(command.publicText===undefined?[]:[command.publicText]))};
        }
        const text=await entry.resource.controls.preview(html,style);
        entry.previewReady=true;
        return {path,text};
      }
      case 'artifact.frame':
        if (!entry.previewReady) fail('ARTIFACT_NO_PREVIEW');
        return entry.resource.controls.frame();
    }
    entry.previewReady=false;
    return {status:'saved'};
  };
}
