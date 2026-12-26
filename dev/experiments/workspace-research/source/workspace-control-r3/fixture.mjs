import {createServer} from 'node:http';
import {randomUUID,randomInt} from 'node:crypto';
import {chromium} from '@playwright/test';
import {Mesh,BoxGeometry,PlaneGeometry,MeshBasicMaterial,Vector3,Raycaster} from 'three';
import {StudioLiveBridge} from '../../apps/mcp-server/StudioLiveBridge.js';
import {ActorRoleRegistry} from '../../apps/mcp-server/ActorRoleRegistry.js';
import {openWorkspace} from '../../sdk/extras/workspace.js';
import {createHeadlessWorld} from '../../sdk/runtime/src/index.js';
import {Control} from './control.mjs';

const pageUI=`<!doctype html><meta charset=utf-8><title>Scoped local console</title><button id="claim">Claim</button><button id="takeover">Take control</button><button id="release">Release</button><br><img width="320" height="180"><output></output>
<script>
const D=location.pathname.slice(1), img=document.querySelector('img'), status=document.querySelector('output');
let link,epoch,view,seq=0,frameURL,live;
async function req(d,verb,body,extra={}){
 const r=await fetch('/desk/'+d+'/'+verb,{method:body?'POST':'GET',headers:{'X-Link':link||'-',...(body?{'Content-Type':'application/json'}:{}),...extra},body:body&&JSON.stringify(body)});
 if(!r.ok)return {code:r.status};return verb==='frame'?{blob:await r.blob(),view:+r.headers.get('x-view')}:{code:r.status,...await r.json()};
}
function clearFrame(){img.removeAttribute('src');if(frameURL)URL.revokeObjectURL(frameURL);frameURL=null;view=null;}
async function frame(){const f=await req(D,'frame');if(!f.blob){clearFrame();return f;}const old=frameURL;frameURL=URL.createObjectURL(f.blob);
 img.src=frameURL;await img.decode();if(old)URL.revokeObjectURL(old);view=f.view;return {view};}
async function lease(mode){const v=await req(D,mode,{});if(v.epoch!=null){epoch=v.epoch;seq=v.nextSeq-1}return v;}
function command(choice){return {op:crypto.randomUUID(),epoch,view,seq:++seq,choice};}
async function act(choice){const a=command(choice),v=await req(D,'click',a);await frame();return v;}
function connect(){live?.close();return new Promise((ok,no)=>{live=new EventSource('/desk/'+D+'/presence');live.onmessage=e=>{link=e.data;ok()};live.onerror=()=>{live.close();clearFrame();no(Error('disconnected'))}});}
for(const mode of ['claim','takeover','release'])document.getElementById(mode).onclick=async()=>{const v=await lease(mode);status.value=JSON.stringify(v)};
img.onclick=async e=>{status.value=JSON.stringify(await act(e.offsetX<160?0:1))};
window.client={req,frame,lease,command,act,connect,disconnect:()=>{live.close();clearFrame()},where:()=>({link,epoch,view}),ready:false};
(async()=>{await connect();await frame();client.ready=true})();
</script>`;
export async function start(){
 const browser=await chromium.launch({headless:true}),world=await createHeadlessWorld({replay:{checkpointEvery:1}});
 const bridge=new StudioLiveBridge(), roles=new ActorRoleRegistry(bridge), desks=new Map(), scopes=new Map(), clients=[], sockets=new Set();
 const owner='fixture-owner',worldId='dispatch-room',inst=randomUUID();let session=bridge.registerAuto(inst,worldId,'runtime-1'),host,url;
 const wall=new Mesh(new BoxGeometry(2,2,.1),new MeshBasicMaterial()),plane=new Mesh(new PlaneGeometry(2,2),new MeshBasicMaterial());
 wall.position.z=1;wall.updateMatrixWorld();plane.updateMatrixWorld();
 const ray=new Raycaster(new Vector3(0,0,2),new Vector3(0,0,-1));
 const visible=id=>ray.intersectObjects(desks.get(id).blocked?[wall,plane]:[plane])[0]?.object===plane;
 const ctrl=new Control(roles,scopes,desks,visible);
 async function site(id){
  const ctx=await browser.newContext({viewport:{width:320,height:180},deviceScaleFactor:1,offline:true,serviceWorkers:'block'});
  const page=await ctx.newPage(),a=randomInt(10,99);let b;do{b=randomInt(10,99)}while(b===a);
  const hi=id==='west',label=hi?'Mass (g)':'ETA (minutes)';
  await page.setContent(`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'"><style>*{box-sizing:border-box}body{margin:0;padding:6px;font:16px sans-serif;color:#211c30;background:#eeeaf3}h3{margin:5px}button{position:absolute;top:80px;width:140px;height:48px;font:20px sans-serif}#a{left:10px}#b{left:170px}ol{position:absolute;top:136px;left:2px;margin:0;font-size:13px}#lamp{position:absolute;right:0;top:145px;width:25px;height:25px;background:#b42135}</style><h3>${id.toUpperCase()} · ${label}</h3><p>${hi?'Register the heavier sample.':'Assign the faster arrival.'}</p><button id=a>Left: ${a}</button><button id=b>Right: ${b}</button><ol></ol><i id=lamp></i><script>
  let ticket;window.issue=t=>ticket=t;document.addEventListener('click',e=>{const t=ticket;ticket=null;if(!e.isTrusted||e.target.tagName!=='BUTTON'||!t||e.target.id!==(t.choice?'b':'a'))return;const receipt=document.createElement('li');receipt.dataset.op=t.op;receipt.textContent=e.target.textContent;const list=document.querySelector('ol');list.prepend(receipt);document.querySelector('#lamp').style.background=list.children.length%2?'#17843c':'#b42135'});</script>`);
  const workspace=await openWorkspace({open:async()=>({capture:async()=>new Blob([await page.screenshot()],{type:'image/png'}),click:async p=>{await page.mouse.click(p.x,p.y)},close:()=>ctx.close()})},{width:320,height:180,input:true});
  desks.set(id,{page,workspace,arm:a=>page.evaluate(t=>window.issue(t),{op:a.op,choice:a.choice}),proven:async a=>(await page.locator('li[data-op="'+a.op+'"]').count())===1,view:1,epoch:0,seq:0,writer:null,inflight:null,blocked:false,solution:(hi?a>b:a<b)?0:1});
 }
 const server=createServer(async(req,res)=>{
  const send=(status,val,headers={})=>{res.writeHead(status,{'Cache-Control':'no-store','Content-Type':'application/json','X-Content-Type-Options':'nosniff',...headers});res.end(val instanceof Uint8Array||typeof val==='string'?val:JSON.stringify(val));};
  try{
   if(req.headers.host!==host)return send(404,{});
   if(req.headers.origin&&req.headers.origin!==url)return send(403,{});
   if(req.method==='GET'&&/^\/(west|east)$/.test(req.url))return send(200,pageUI,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; img-src blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"});
   const m=/^\/desk\/(west|east)\/(presence|frame|claim|release|takeover|click|cancel)$/.exec(req.url);
   if(!m)return send(404,{});const [,id,verb]=m,token=req.headers.cookie?.match(/(?:^|; )role=([a-f0-9]{64})(?:;|$)/)?.[1]||'';
   const r=ctrl.principal(token,id),link=req.headers['x-link'];
   if(req.method==='GET'&&verb==='presence'){
    const l=ctrl.attach(r);res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});res.write('data: '+l+'\n\n');res.on('close',()=>ctrl.detach(r,l));return;
   }
   if(req.method==='GET'&&verb==='frame'){
    const f=await ctrl.frame(r,id,link),buf=Buffer.from(await f.blob.arrayBuffer());ctrl.live(r,id,link);
    return send(200,buf,{'Content-Type':'image/png','X-View':String(f.view)});
   }
   if(req.method!=='POST'||req.headers.origin!==url||req.headers['content-type']!=='application/json')return send(405,{});
   let body='';for await(const chunk of req){body+=chunk;if(body.length>768)return send(413,{})}
   const a=JSON.parse(body);if(!a||Array.isArray(a)||typeof a!=='object')return send(400,{});
   if(verb==='cancel'&&Object.keys(a).join()==='op')return send(200,ctrl.cancel(r,id,link,a.op));
   if(verb==='click'){
    if(Object.keys(a).sort().join()!=='choice,epoch,op,seq,view')return send(400,{});
    const result=await ctrl.click(r,id,link,a);ctrl.live(r,id,link);if(fault.drop){fault.drop=false;res.writeHead(200,{'Content-Type':'application/json','Content-Length':80});res.write('{',()=>res.destroy());return}
    return send(200,result);
   }
   if(!['claim','takeover','release'].includes(verb)||Object.keys(a).length)return send(400,{});
   return send(200,ctrl.lease(r,id,link,verb));
  }catch(e){if(!res.headersSent)send(e.status??(e.code==='ROLE_EXPIRED'?401:500),{error:e.status?e.message:'unavailable'});}
 });
 const fault={drop:false};server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s))});
 async function close(){
   for(const c of clients)await c.ctx.close().catch(()=>{});for(const s of desks.values())await s.workspace.close().catch(()=>{});
   const contexts=browser.contexts().length;await browser.close();const ends=[...sockets].map(s=>new Promise(ok=>{s.once('close',ok);s.destroy()}));if(server.listening)await new Promise(ok=>server.close(ok));await Promise.all(ends);
   await new Promise(ok=>setImmediate(ok));world.dispose();wall.material.dispose();wall.geometry.dispose();plane.material.dispose();plane.geometry.dispose();bridge.dispose();
   return {contexts,sockets:sockets.size,listening:server.listening};
 }
 async function grant(id,kind='actor',actorId=id+'-'+kind,sessionId=session.worldSessionId){
  const g=roles.grant(owner,{worldSessionId:sessionId,actorId,ttlSeconds:180}),r=roles.authenticate(g.token);
  scopes.set(r.identity,{kind,desk:id,session:session.worldSessionId,world:worldId,generation:bridge.sessions.get(session.worldSessionId).generation??0});
  return {g,r};
 }
 async function client(id,kind='actor',actorId){
  const {g,r}=await grant(id,kind,actorId),ctx=await browser.newContext({viewport:{width:480,height:320},serviceWorkers:'block'});
  const c={ctx,r,g,id};clients.push(c);await ctx.addCookies([{name:'role',value:g.token,url,httpOnly:true,sameSite:'Strict'}]);
  const page=c.page=await ctx.newPage();page.setDefaultTimeout(5000);await page.goto(url+'/'+id,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>client.ready);
  return c;
 }
 try{
  await world.init();await Promise.all(['west','east'].map(site));await new Promise((ok,no)=>server.once('error',no).listen(0,'127.0.0.1',ok));
  host='127.0.0.1:'+server.address().port;url='http://'+host;
  return {ctrl,roles,bridge,world,desks,client,grant,close,fault,url,owner,session,reconnect:()=>session=bridge.registerAuto(inst,worldId,'runtime-1'),get sessionNow(){return session}};
 }catch(e){await close();throw e}
}
