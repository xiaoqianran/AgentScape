// Trusted host only; a guest is opened lazily and reused during one resident session.
import {spawn} from 'node:child_process';
import {isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';

const bridge=fileURLToPath(new URL('./bridge.py',import.meta.url));
const limit=4*1024*1024;
function identity(owner){
  const values=['world','actor','session'].map(k=>owner?.[k]);
  if(values.some(v=>typeof v!=='string'||!v.length||v.length>128))
    throw new TypeError('Authenticated principal required');
  return {world:values[0],actor:values[1],session:values[2]};
}

export function modalSessionProvider({python,app,volume,idleMs=300000}, launch=spawn){
  if(typeof python!=='string'||!isAbsolute(python)||typeof app!=='string'||! /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(app)
    ||(volume!==undefined&&(typeof volume!=='string'||! /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(volume)))
    ||!Number.isSafeInteger(idleMs)||idleMs<1||idleMs>300000)
    throw new TypeError('Invalid trusted computer configuration');
  const active=new Map();
  const keyFor=id=>JSON.stringify([id.world,id.actor]);
  function start(id,key,profile){
    const entry={id,profile,closing:false,unknown:false,pending:null,idle:null,buffer:Buffer.alloc(0)};
    active.set(key,entry);
    let child;
    try{child=launch(python,['-E','-s','-B',bridge,app,'--session',...(volume===undefined?[]:[volume]),...(profile==='linux-cli'?[]:[profile])],
      {windowsHide:true,stdio:['pipe','pipe','ignore']});}
    catch{entry.unknown=true;throw Error('Computer allocation not confirmed');}
    entry.child=child;
    let complete;
    entry.done=new Promise(resolve=>{complete=resolve;});
    const reject=error=>{
      if(entry.pending){const p=entry.pending;entry.pending=null;clearTimeout(p.timeout);p.reject(error);}
    };
    function end(){
      clearTimeout(entry.idle);
      if(!entry.closing){entry.closing=true;child.stdin.end();}
      return entry.done;
    }
    entry.end=end;
    function bad(){
      entry.unknown=true;reject(Error('Computer completion not confirmed'));void end();
    }
    child.on('error',bad);child.stdin.on('error',bad);child.stdout.on('error',bad);
    child.stdout.on('data',chunk=>{
      if(entry.unknown)return;
      if(!entry.pending||entry.buffer.length+chunk.length>limit){bad();return;}
      entry.buffer=Buffer.concat([entry.buffer,chunk]);
      const newline=entry.buffer.indexOf(10);
      if(newline<0)return;
      if(newline!==entry.buffer.length-1){bad();return;}
      let result;
      try{result=JSON.parse(entry.buffer.toString('utf8',0,newline));
        if(profile==='linux-cli'?(!Array.isArray(result?.exitCodes)||!Object.hasOwn(result,'project')):!result?.desktop)throw Error();}
      catch{bad();return;}
      entry.buffer=Buffer.alloc(0);
      const p=entry.pending;entry.pending=null;clearTimeout(p.timeout);
      entry.idle=setTimeout(()=>{void end();},idleMs);
      entry.idle.unref?.();
      p.resolve(result);
    });
    child.on('close',code=>{
      clearTimeout(entry.idle);entry.closing=true;
      const clean=[0,2,3].includes(code)&&!entry.unknown;
      reject(Error(code===2?'Invalid computer request':code===3?'Computer operation failed':'Computer completion not confirmed'));
      if(clean)active.delete(key);else entry.unknown=true;
      complete(clean);
    });
    return entry;
  }
  async function send(owner,profile,request){
      const id=identity(owner),key=keyFor(id);
      const body=JSON.stringify({owner:id,...request})+'\n';
      if(Buffer.byteLength(body)>limit)throw RangeError('Project too large');
      let e=active.get(key);
      if(e&&(e.profile!==profile||e.id.session!==id.session||e.closing||e.unknown||e.pending))
        throw Error('Computer unavailable: capacity or session');
      if(!e){if(profile!=='linux-cli'&&request.desktop?.action!=='frame')throw Error('Desktop expired: reconnect before input');if(active.size>=2)throw Error('Computer unavailable: capacity');e=start(id,key,profile);}
      clearTimeout(e.idle);
      return new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>{
          e.unknown=true;e.pending=null;reject(Error('Computer completion not confirmed'));void e.end();
        },profile==='linux-cli'?150000:300000);
        e.pending={resolve,reject,timeout};
        e.child.stdin.write(body,error=>{if(error&&e.pending){e.unknown=true;clearTimeout(timeout);e.pending=null;reject(Error('Computer completion not confirmed'));void e.end();}});
      });
  }
  return {
    runProject:(owner,{project,run,export:files=[]})=>send(owner,'linux-cli',{project,run,export:files}),
    async desktop(owner,profile,op){
      if(!volume||!['linux-desktop','windows-desktop'].includes(profile))throw TypeError('Invalid desktop configuration');
      const {desktop}=await send(owner,profile,{desktop:op});return desktop;
    },
    inspect(owner){
      const id=identity(owner),e=active.get(keyFor(id));
      return e?.id.session===id.session?{profile:e.profile,busy:!!e.pending,closing:e.closing}:null;
    },
    async close(owner){
      const id=identity(owner),e=active.get(keyFor(id));
      if(!e)return;
      if(e.id.session!==id.session||e.pending)throw Error('Computer unavailable: busy or session');
      if(e.unknown||!await e.end())throw Error('Computer termination not confirmed');
    },
  };
}
