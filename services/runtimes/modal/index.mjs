// Server-only: capability passed to the authenticated host, never to Studio or MCP.
import {execFile} from 'node:child_process';
import {isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {screenWorkspaceProvider} from '../../workspace-providers/remote-screen.mjs';
import {httpScreenTransport} from '../../workspace-providers/http.mjs';
import {modalSessionProvider} from './session.mjs';
import {z} from 'zod/v4';

const bridge = fileURLToPath(new URL('./bridge.py', import.meta.url));
const limit = 4 * 1024 * 1024;

export function modalComputerProvider({python, app}, launch = execFile) {
  if (typeof python !== 'string' || !isAbsolute(python) || typeof app !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(app))
    throw new TypeError('Expected an absolute host Python path and an existing Modal App name');
  const active = new Set();
  return {
    async runProject(owner, {project, run, export: files = []}) {
      // owner must come from the host session, not from the project or tool call.
      const identity = ['world', 'actor', 'session'].map(k => owner?.[k]);
      if (identity.some(v => typeof v !== 'string' || !v.length || v.length > 128))
        throw new TypeError('Authenticated principal required');
      const key = JSON.stringify(identity);
      const body = JSON.stringify({owner:{world:identity[0],actor:identity[1],session:identity[2]},project,run,export:files});
      if (Buffer.byteLength(body) > limit) throw new RangeError('Project too large');
      if (active.has(key) || active.size >= 2) throw new Error('Computer unavailable: capacity');
      active.add(key);
      return new Promise((resolve, reject) => {
        const child = launch(python, ['-E', '-s', '-B', bridge, app],
          {timeout:150000, maxBuffer:limit, windowsHide:true, encoding:'utf8'}, (error, stdout) => {
            if (error) {
              // Invalid input never allocates. Ambiguous cloud or child failure
              // keeps the slot blocked for operator reconciliation; do not retry.
              if (error.code === 2 || error.code === 3) active.delete(key);
              const reason = {2:'Invalid computer request', 3:'Computer operation failed'};
              reject(new Error(reason[error.code] || 'Computer completion not confirmed'));
              return;
            }
            try { const result = JSON.parse(stdout); active.delete(key); resolve(result); }
            catch { reject(new Error('Invalid computer response')); }
          });
        child.stdin.on('error', () => {}); // final status is handled above
        child.stdin.end(body);
      });
    }
  };
}

export {modalSessionProvider};

// Backward-compatible injected transport or explicit host-only HTTPS configuration.
export const modalWorkspaceProvider = screenWorkspaceProvider;
export function modalHttpWorkspaceProvider(endpoint, {token, key, secret, timeoutMs} = {}) {
  return screenWorkspaceProvider(httpScreenTransport(endpoint,{token,modalProxy:{key,secret},timeoutMs}));
}


const name=z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
const catalog=z.record(z.string().regex(/^[a-z][a-z0-9_.-]{0,63}$/),z.discriminatedUnion('mode',[
  z.object({mode:z.literal('function'),app:name,fn:name}).strict(),
  z.object({mode:z.literal('app'),url:z.string().refine(value=>{
    if(!URL.canParse(value))return false;
    const u=new URL(value);
    return u.protocol==='https:'&&u.hostname.endsWith('.modal.run')&&!u.port&&!u.username&&!u.password&&!u.hash;
  })}).strict()
]));

// Bounded one-shot host processes. Long-lived desktop sessions use session.mjs.
function worker(python,args,body,timeout,maxBuffer){
  return new Promise((resolve,reject)=>{
    const child=execFile(python,['-E','-s','-B',bridge,...args],
      {windowsHide:true,timeout,maxBuffer},(error,out)=>{
        if(error)return reject(Error('Modal worker unavailable'));
        resolve(out.trim());
      });
    child.stdin.on('error',reject);
    child.stdin.end(body);
  });
}

export async function renderModalProject(env,project){
  const body=JSON.stringify(project);
  if(Buffer.byteLength(body)>96000)throw Error('Project too large');
  return Buffer.from(await worker(env.MODAL_HOST_PYTHON,[env.AGENTSCAPE_MODAL_APP,'--studio'],body,360000,3100000),'base64');
}

async function invoke(python,target,input){
  const body=JSON.stringify(input)+'\n';
  if(Buffer.byteLength(body)>65536)throw Error('Input too large');
  if(target.mode==='function'){
    const reply=JSON.parse(await worker(python,[target.app,'--function',target.fn],body,150000,262144));
    if(!Object.hasOwn(reply,'result'))throw Error('Function unavailable');
    return reply.result;
  }
  const res=await fetch(target.url,{method:'POST',body,headers:{'content-type':'application/json'},
    redirect:'error',signal:AbortSignal.timeout(150000)});
  if(!res.ok){await res.body?.cancel();throw Error('App unavailable');}
  let size=0;
  const chunks=[];
  for await(const chunk of res.body){
    if((size+=chunk.length)>262144)throw Error('Reply too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

// Host owns routes and identity. No request may supply a deployment or URL.
export function createModalRuntime(config,{sandbox=modalSessionProvider(config),call=invoke}={}){
  const routes=catalog.parse(config.targets??{});
  const busy=new Set();
  const targets=Object.entries(routes).map(([target,{mode}])=>({target,mode}));
  async function execute(owner,{mode='auto',target,input}){
    const route=Object.hasOwn(routes,target)?routes[target]:null;
    if(target==='project'||target==='desktop'){
      if(mode!=='auto'&&mode!=='sandbox')throw Error('Invalid mode');
      return target==='project'?sandbox.runProject(owner,input):sandbox.desktop(owner,input.profile,input.op);
    }
    if(!route||(mode!=='auto'&&mode!==route.mode)||busy.has(target))throw Error('Unavailable target');
    busy.add(target);
    try{return await call(config.python,route,input);}
    finally{busy.delete(target);}
  }
  if(targets.some(t=>['project','desktop'].includes(t.target)))throw Error('Reserved target');
  return {
    targets,execute,
    browse:async url=>JSON.parse(await worker(config.python,[config.app,'--browse',url],'',240000,65536)),
    runProject:(owner,input)=>execute(owner,{target:'project',input}),
    desktop:(owner,profile,op)=>execute(owner,{target:'desktop',input:{profile,op}}),
    inspect:owner=>({targets,session:sandbox.inspect(owner)}),
    close:owner=>sandbox.close(owner)
  };
}
