import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {SessionManager} from './SessionManager.js';
import {mkdir,readdir,rmdir} from 'node:fs/promises';
import {withWorldFileLock} from '../shared/node/WorldFileLock.js';
import {ownerScopeHash,ownerSnapshotFile} from '../agent-host/OwnerSnapshotFile.mjs';

const taskNames=new Set(['open-cabinet','close-cabinet']);
const validId=id=>typeof id==='string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u.test(id);
const fail=code=>{throw Object.assign(new Error(code),{code});};
const CAPACITY=128;

// The supervisor (not a viewer) owns this lifetime. A caller capability is an
// opaque object supplied by the trusted authentication layer, never a wire field.
export async function withPersistentHome({directory,worldId,ownerId,principal,wakeDelayMs=0},serve){
  if(!principal||typeof principal!=='object'||typeof serve!=='function'||
    !Number.isSafeInteger(wakeDelayMs)||wakeDelayMs<0||wakeDelayMs>30000)fail('HOME_HOST_CONFIG');
  const scope=ownerScopeHash(worldId,ownerId);
  const file=ownerSnapshotFile(directory,{kind:'home-world',worldId,actorId:ownerId,maxBytes:1048576});
  await mkdir(directory,{recursive:true,mode:0o700});
  return withWorldFileLock(join(directory,'home-'+scope+'.mutex.sqlite'),async()=>{
    const root=join(directory,'home-session-'+scope);
    await mkdir(root,{recursive:true,mode:0o700});
    // A killed manager leaves an empty UUID folder. Reclaim only its own
    // empty directories under the exclusive lock, never other scopes' files.
    for(const e of await readdir(root,{withFileTypes:true})){
      if(e.isDirectory()&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(e.name))await rmdir(join(root,e.name));
    }
    const manager=new SessionManager({root,maxSessions:1,ttlMs:Infinity,
      hostOptions:{layout:'a',codeExecution:{mode:'disabled'}}});
    try {
      const {worldSessionId:epoch}=await manager.create(ownerId);
      const host=manager.get(ownerId,epoch).host;
      const {actorId,cabinetId}=host.layout.refs;
      const snapshot=()=>host.world.serialize({name:'Persistent workshop'});
      const readDoor=()=>structuredClone(host.inspect(cabinetId).articulation.parts.find(p=>p.partName==='door')?.live??null);
      let record=await file.read();
      if(record===undefined){
        record={schema:'agentscape.persistent-workshop.v1',scope,snapshot:snapshot(),receipts:[]};
        await file.write(record);
      }else{
        const rows=record?.receipts;
        if(record?.schema!=='agentscape.persistent-workshop.v1'||record.scope!==scope||!Array.isArray(rows)||
          rows.length>CAPACITY||new Set(rows.map(r=>r?.id)).size!==rows.length||rows.some((r,i)=>
            !validId(r?.id)||!taskNames.has(r.task)||r.version!==i+1||!['accepted','verified','unknown'].includes(r.status)))
          fail('HOME_HOST_BAD_CHECKPOINT');
        await manager.run(ownerId,epoch,()=>host.world.restoreSnapshot(record.snapshot));
        // A process may die on either side of a physical action. Only its last
        // atomically committed snapshot is authoritative; don't execute it again.
        if(rows.some(r=>r.status==='accepted')){
          record={...record,receipts:rows.map(r=>r.status==='accepted'?{...r,status:'unknown'}:r)};
          await file.write(record);
        }
      }
      let door=readDoor(),busy=false,closing=false,fault=false,active=Promise.resolve();
      const authorize=p=>{if(closing||p!==principal)fail('HOME_HOST_FORBIDDEN');};
      const receipt=id=>structuredClone(record.receipts.find(r=>r.id===id)??null);
      const update=async next=>{await file.write(next);record=next;};
      async function submit(caller,{id,task,epoch:lease,expectedVersion}={}){
        authorize(caller);
        if(lease!==epoch)fail('HOME_HOST_STALE_SESSION');
        if(!validId(id)||!taskNames.has(task)||!Number.isSafeInteger(expectedVersion)||expectedVersion<0)
          fail('HOME_HOST_BAD_REQUEST');
        const previous=receipt(id);
        if(previous){
          if(previous.task!==task||expectedVersion!==previous.version-1)fail('HOME_HOST_REQUEST_CONFLICT');
          return previous;
        }
        if(fault)fail('HOME_HOST_REOPEN_REQUIRED');
        if(busy)fail('HOME_HOST_BUSY');
        if(expectedVersion!==record.receipts.length)fail('HOME_HOST_VERSION_CONFLICT');
        if(expectedVersion>=CAPACITY)fail('HOME_HOST_RECEIPT_CAPACITY');
        busy=true;
        const row={id,task,version:expectedVersion+1,status:'accepted'};
        const accepted=update({...record,receipts:[...record.receipts,row]});
        active=accepted.then(async()=>{
          await wait(wakeDelayMs); // one finite wake; no background physics clock
          const result=await manager.run(ownerId,epoch,(_s,signal)=>host.execute('approachAndInteract',
            {actorId,targetId:cabinetId,action:task==='open-cabinet'?'open':'close'},signal));
          if(result.state!=='verified')fail('HOME_HOST_TASK_UNVERIFIED');
          const nextDoor=readDoor();
          const finished={...row,status:'verified',steps:result.steps,tick:result.tick};
          await update({...record,snapshot:snapshot(),receipts:[...record.receipts.slice(0,-1),finished]});
          door=nextDoor;
        }).catch(()=>{
          // Do not run further tasks in this possibly changed runtime. On
          // reopen, accepted becomes unknown and the last committed state wins.
          fault=true;
          if(record.receipts.at(-1)?.id===id && record.receipts.at(-1).status==='accepted'){
            record={...record,receipts:[...record.receipts.slice(0,-1),{...row,status:'unknown'}]};
          }
        }).finally(()=>{busy=false;});
        await accepted;
        return structuredClone(row);
      }
      const api=Object.freeze({
        observe(caller){authorize(caller);return {worldId,epoch,version:record.receipts.length,
          tick:host.world.simulation.tick,phase:fault?'reopen-required':busy?'working':'idle',actorId,cabinetId,door:structuredClone(door)};},
        receipt(caller,id){authorize(caller);if(!validId(id))fail('HOME_HOST_BAD_REQUEST');return receipt(id);},
        submit,
      });
      try{return await serve(api);}
      finally{closing=true;await active;}
    }finally{await manager.dispose();}
  });
}
