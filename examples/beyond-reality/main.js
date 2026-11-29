import {openCodeProject} from '../../application/native-scene/CodeProject.js';
import {StudioLiveBridgeClient} from '../../apps/studio/bridge/StudioLiveBridgeClient.js';
const status=document.querySelector('#status'), buttons=[...document.querySelectorAll('button')];let session,bridge;
const lock=v=>buttons.forEach(b=>b.disabled=v);
async function open(project){const next=await openCodeProject({project,container:document.querySelector('#world'),authorized:true});try{session?.close();}catch(e){next.close();throw e;}bridge?.dispose();session=next;bridge=new StudioLiveBridgeClient({...session,serverUrl:'http://127.0.0.1:'+(new URLSearchParams(location.search).get('mcpPort')||'39015')});bridge.subscribe(()=>document.querySelector('#bridge').textContent='MCP '+bridge.snapshot().status);bridge.setAutoEnabled(document.querySelector('#mcp').checked);status.textContent='Ready · '+session.scene.inspect('portal').state.zone;}
async function run(target,name,args){lock(true);try{const job=session.scene.interact({action:'invoke',target,name,args});const done=await session.scene.waitJob(job.id);status.textContent=done.status+' / '+done.result.verification.status+' · '+session.scene.inspect('portal').state.zone;return done;}finally{lock(false);}}
function bind(el,fn){el.onclick=async()=>{try{await fn();}catch(e){status.textContent=e.message;}};}
for(const b of document.querySelectorAll('[data-zone]'))bind(b,()=>run('portal','teleport',{destination:b.dataset.zone}));
bind(document.querySelector('#levitate'),()=>run('aurora','levitate',{enabled:!session.scene.inspect('aurora').state.enabled}));
bind(document.querySelector('#fold'),()=>run('eclipse','fold',{enabled:!session.scene.inspect('eclipse').state.folded}));
bind(document.querySelector('#save'),async()=>{lock(true);try{const saved=(await session.scene.save()).value;await open(saved);status.textContent='Restored · '+session.scene.inspect('portal').state.zone;}finally{lock(false);}});
document.querySelector('#mcp').onchange=e=>bridge?.setAutoEnabled(e.target.checked);
window.beyondReality={get session(){return session;},run};
lock(true);try{const r=await fetch('/code-projects/catalog/beyond-reality.json');if(!r.ok)throw Error('Project load failed');await open(await r.json());lock(false);}catch(e){status.textContent=e.message;}
