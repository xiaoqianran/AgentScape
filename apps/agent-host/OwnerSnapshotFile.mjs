// Trusted application-private directory and stable world/actor namespace, no model filesystem.
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,open,rename,lstat,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';

const scope=s=>typeof s==='string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(s);
const fail=code=>{throw new TypeError(code);};
export const ownerScopeHash=(worldId,actorId)=>createHash('sha256').update(JSON.stringify([worldId,actorId])).digest('hex');
export function ownerSnapshotFile(directory,{kind,worldId,actorId,maxBytes}) {
  if (typeof directory!=='string' || !directory || !scope(worldId) || !scope(actorId) ||
      !/^[a-z][a-z-]{0,31}$/.test(kind) || !Number.isSafeInteger(maxBytes) || maxBytes<1 || maxBytes>1048576)
    fail('OWNER_SNAPSHOT_CONFIG');
  const hash=ownerScopeHash(worldId,actorId);
  directory=resolve(directory);
  const target=join(directory,kind+'-'+hash+'.json');
  return {
    async read(){
      let stat;
      try {stat=await lstat(target);}
      catch(err){if(err.code==='ENOENT')return undefined;throw err;}
      if(!stat.isFile())fail('OWNER_SNAPSHOT_NOT_FILE');
      if(stat.size>maxBytes)fail('OWNER_SNAPSHOT_TOO_LARGE');
      const file=await open(target,'r');
      try{
        const opened=await file.stat();
        if(!opened.isFile() || opened.dev!==stat.dev || opened.ino!==stat.ino)fail('OWNER_SNAPSHOT_NOT_FILE');
        const bytes=Buffer.alloc(maxBytes+1);let used=0;
        while(used<bytes.length){
          const {bytesRead}=await file.read(bytes,used,bytes.length-used,null);
          if(!bytesRead)break;
          used+=bytesRead;
        }
        if(used>maxBytes)fail('OWNER_SNAPSHOT_TOO_LARGE');
        return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,used)));
      }finally{await file.close();}
    },
    async write(snapshot){
      const body=JSON.stringify(snapshot);
      if(typeof body!=='string'||Buffer.byteLength(body)>maxBytes)fail('OWNER_SNAPSHOT_TOO_LARGE');
      await mkdir(directory,{recursive:true,mode:0o700});
      const temp=target+'.'+randomUUID()+'.tmp';
      let owned=false;
      try{
        const file=await open(temp,'wx',0o600);owned=true;
        try{await file.writeFile(body);await file.sync();}finally{await file.close();}
        await rename(temp,target);
      }finally{if(owned)await rm(temp,{force:true});}
    },
  };
}
