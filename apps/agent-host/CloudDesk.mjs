import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {z} from 'zod/v4';
import {createHomeComputerTools} from './HomeComputerTools.mjs';
import {modalSessionProvider} from '../../services/workspace-providers/modal-sandbox/session.mjs';

const bridge=fileURLToPath(new URL('../../services/workspace-providers/modal-sandbox/browse.py',import.meta.url));
export function cloudConfig(env){
  const python=env.MODAL_HOST_PYTHON,app=env.AGENTSCAPE_MODAL_APP,volume=env.AGENTSCAPE_MODAL_VOLUME;
  if(!volume)throw Error('Dedicated v2 Volume required');
  const domains=(env.HOME_BROWSER_DOMAINS||'').split(',').map(x=>x.trim()).filter(Boolean);
  if(domains.length>8||domains.some(x=>!/^([a-z0-9-]+\.)+[a-z]{2,63}$/.test(x)))throw Error('Invalid browser domain');
  return {provider:modalSessionProvider({python,app,volume}),domains,async browse(url){
    const {stdout}=await promisify(execFile)(python,['-E','-s','-B',bridge,app,url],{timeout:240000,maxBuffer:65536,windowsHide:true});
    return JSON.parse(stdout);
  }};
}

// One grant pair per workshop. Viewing never allocates or extends a guest.
export function cloudDesk({provider,roles,authorRole,reviewerRole,domains=[],browse,notify,clearViewer=async()=>{},now=Date.now}){
  if(authorRole===reviewerRole||authorRole.owner!==reviewerRole.owner||authorRole.worldId!==reviewerRole.worldId||
    authorRole.actorId===reviewerRole.actorId||authorRole.worldSessionId!==reviewerRole.worldSessionId)throw Error('Invalid pair');
  let owner,frame,grant,timer,closed=false,reading=false;
  const active=()=>!closed&&roles.active(authorRole);
  const allowed=mode=>active()&&grant?.mode===mode&&grant.until>now()&&(mode==='room'||roles.active(reviewerRole));
  async function hide(){
    const mode=grant?.mode;
    clearInterval(timer);grant=null;
    if(mode==='room')await notify(false);
    if(mode==='reviewer')await clearViewer();
  }
  async function share(mode,ms=60000){
    await hide();
    if(!frame||!active()||!['room','reviewer'].includes(mode)||!Number.isSafeInteger(ms)||ms<1||ms>60000)
      throw Error('Desktop frame and bounded grant required');
    grant={mode,until:now()+ms};
    if(!allowed(mode)){grant=null;throw Error('Inactive grant');}
    timer=setInterval(()=>{if(!allowed(mode))void hide().catch(()=>{});},Math.min(ms,250));
    timer.unref();
    if(mode==='room')try{await notify(true);}catch(error){await hide();throw error;}
  }
  const register=createHomeComputerTools({roles,allow:r=>r===authorRole&&active(),provider:{
    runProject(id,args){owner=id;return provider.runProject(id,args);},
    async desktop(id,profile,op){
      owner=id;
      const result=await provider.desktop(id,profile,op);
      if(op.action==='frame'&&active()){
        frame=result.png;
        if(allowed('room'))await notify(true);
      }
      return result;
    },
    async close(id){frame=null;await hide();await provider.close(id);}
  }});
  const denied=()=>({isError:true,content:[{type:'text',text:'Unavailable'}]});
  return {
    share,hide,
    async artwork(png){
      await hide();
      if(!active())throw Error('Expired artist');
      frame=png;
    },
    get reviewing(){return allowed('reviewer');},
    get room(){return grant?.mode==='room';},
    capture(){
      if(!allowed('room')||!frame)throw Error('Private desktop');
      return new Blob([Buffer.from(frame,'base64')],{type:'image/png'});
    },
    register(server,role){
      register(server,role);
      if(role===reviewerRole&&roles.active(role))server.registerTool('home_shared_frame',{
        description:'Read the latest explicitly shared frame. No keyboard or mouse permission.',
        inputSchema:z.object({}).strict()
      },async()=>allowed('reviewer')&&frame?{content:[{type:'image',mimeType:'image/png',data:frame}]}:denied());
      if(role!==authorRole||!active()||!domains.length)return;
      server.registerTool('home_browser_read',{description:'Read untrusted public text from '+domains.join(', '),
        inputSchema:z.object({url:z.string().max(1500)}).strict()},async({url})=>{
        if(!active()||reading)return denied();
        reading=true;
        try{
          const u=new URL(url);
          if(u.protocol!=='https:'||u.port||u.username||u.password||!domains.includes(u.hostname))return denied();
          const data=await browse(u.href);
          return active()?{content:[{type:'text',text:JSON.stringify({untrusted:data})}]}:denied();
        }catch{return denied();}finally{reading=false;}
      });
    },
    async dispose(){closed=true;frame=null;try{await hide();}finally{if(owner)await provider.close(owner);}}
  };
}
