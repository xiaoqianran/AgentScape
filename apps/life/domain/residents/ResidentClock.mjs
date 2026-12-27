// Life owns calendar and pending obligations, never the Engine's physical clock.
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {ownerScopeHash,ownerSnapshotFile} from '../../../agent-host/OwnerSnapshotFile.mjs';
import {withWorldFileLock} from '../../../shared/node/WorldFileLock.js';

const SCHEMA='agentscape.life-resident-clock.v1';
const CAPACITY=256;
const id=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u.test(v);
const uint=v=>Number.isSafeInteger(v)&&v>=0;
const exact=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&
  Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const fail=code=>{throw Object.assign(new Error(code),{code});};
const fields=['id','residentId','dueMinute','kind','label'];
const validEvent=e=>id(e.id)&&id(e.residentId)&&uint(e.dueMinute)&&
  ['routine','physical'].includes(e.kind)&&typeof e.label==='string'&&
  e.label.trim()===e.label&&e.label.length>0&&e.label.length<=160&&!/[\u0000-\u001f\u007f]/u.test(e.label);
const eventStatus=(e,minute)=>e.dueMinute>minute?'scheduled':e.kind==='physical'?'awaiting-execution':'due';

export async function withResidentClock({
  directory,worldId,ownerId,principal,now=Date.now,msPerGameMinute=60000,pollMs=60000,verifiedReceipt,
},serve){
  if(!id(worldId)||!id(ownerId)||!principal||typeof principal!=='object'||
      typeof serve!=='function'||typeof now!=='function'||!Number.isSafeInteger(msPerGameMinute)||
      msPerGameMinute<1||!Number.isSafeInteger(pollMs)||pollMs<0||pollMs>2147483647)
    fail('LIFE_CLOCK_CONFIG');
  const scope=ownerScopeHash(worldId,ownerId);
  const file=ownerSnapshotFile(directory,{kind:'life-resident-clock',worldId,actorId:ownerId,maxBytes:262144});
  const wall=()=>{const t=now();if(!uint(t))fail('LIFE_CLOCK_BAD_TIME');return t;};
  await mkdir(directory,{recursive:true,mode:0o700});
  return withWorldFileLock(join(directory,'life-resident-clock-'+scope+'.mutex.sqlite'),async()=>{
    const epoch=randomUUID();
    let state=await file.read();
    const restored=state!==undefined;
    const validRecord=s=>exact(s,[...(Object.hasOwn(s??{},'pages')?['pages']:[]),'schema','scope','worldId','msPerGameMinute','wallAnchorMs','gameMinute','revision','events'])&&
      s.schema===SCHEMA&&s.scope===scope&&s.worldId===worldId&&s.msPerGameMinute===msPerGameMinute&&
      (!Object.hasOwn(s,'pages')||uint(s.pages))&&uint(s.wallAnchorMs)&&uint(s.gameMinute)&&uint(s.revision)&&Array.isArray(s.events)&&
      s.events.length<=CAPACITY&&new Set(s.events.map(e=>e?.id)).size===s.events.length&&
      s.events.every(e=>exact(e,[...fields,'status'])&&validEvent(e)&&e.status===eventStatus(e,s.gameMinute));
    if(state===undefined){
      state={schema:SCHEMA,scope,worldId,msPerGameMinute,wallAnchorMs:wall(),gameMinute:0,revision:0,events:[]};
      await file.write(state);
    }else if(!validRecord(state))fail('LIFE_CLOCK_BAD_CHECKPOINT');

    // The clock checkpoint commits a page and the replacement event together.
    // An interrupted write can leave an unreferenced page, never a missing pending event.
    const archived=new Map();
    const pageFile=n=>ownerSnapshotFile(join(directory,'shift-history',String(n)),
      {kind:'completed',worldId,actorId:ownerId,maxBytes:262144});
    const readPage=async n=>{
      const page=await pageFile(n).read();
      if(page?.scope!==scope||page.index!==n||!Array.isArray(page.rows)||!page.rows.length||page.rows.length>128||
          page.rows.some(r=>!exact(r,['event','receipt'])||!exact(r.event,[...fields,'status'])||
            !validEvent(r.event)||r.event.kind!=='physical'||r.event.status!=='awaiting-execution'||
            r.event.dueMinute>state.gameMinute||r.receipt?.status!=='verified'||
            r.receipt.id!==r.event.id||r.receipt.residentId!==r.event.residentId))
        fail('LIFE_CLOCK_BAD_CHECKPOINT');
      return page.rows;
    };
    for(let n=0;n<(state.pages??0);n++){
      for(const {event} of await readPage(n)){
        if(archived.has(event.id))fail('LIFE_CLOCK_BAD_CHECKPOINT');
        archived.set(event.id,n);
      }
    }
    if(state.events.some(e=>archived.has(e.id)))fail('LIFE_CLOCK_BAD_CHECKPOINT');

    let closing=false,fault=false,tail=Promise.resolve(),timer;
    const authorize=caller=>{if(closing||caller!==principal)fail('LIFE_CLOCK_FORBIDDEN');};
    function enqueue(fn){
      const work=tail.then(()=>{if(fault)fail('LIFE_CLOCK_REOPEN_REQUIRED');return fn();});
      tail=work.catch(()=>{});
      return work;
    }
    const view=()=>{
      const {schema,worldId,gameMinute,revision,events}=state;
      return structuredClone({schema,worldId,epoch,gameMinute,revision,events});
    };
    async function commit(next){
      if(!validRecord(next))fail('LIFE_CLOCK_INVALID_STATE');
      try{await file.write(next);state=next;}
      catch(err){fault=true;clearInterval(timer);throw err;}
    }
    async function advance(){
      // Exact remainder kept in the anchor; a backwards clock cannot undo a day.
      const elapsed=Math.max(0,Math.floor((wall()-state.wallAnchorMs)/msPerGameMinute));
      if(!elapsed)return;
      const gameMinute=state.gameMinute+elapsed;
      await commit({...state,gameMinute,revision:state.revision+1,
        wallAnchorMs:state.wallAnchorMs+elapsed*msPerGameMinute,
        events:state.events.map(e=>({...e,status:eventStatus(e,gameMinute)}))});
    }
    // Reconcile persisted wall time exactly once on startup. This is bounded by
    // stored event count, independent of elapsed minutes or number of physics steps.
    await advance();
    const api=Object.freeze({
      restored,
      isArchived(caller,id){authorize(caller);return archived.has(id);},
      observe(caller){authorize(caller);return {...view(),fault};},
      tick(caller){authorize(caller);return enqueue(async()=>{await advance();return view();});},
      schedule(caller,{epoch:lease,expectedRevision,event}={}){
        authorize(caller);
        if(lease!==epoch)fail('LIFE_CLOCK_STALE_SESSION');
        if(!uint(expectedRevision)||!exact(event,fields)||!validEvent(event))fail('LIFE_CLOCK_BAD_EVENT');
        const requested=structuredClone(event);
        return enqueue(async()=>{
          // Event ID identifies an obligation, independent of clock revision.
          let existing=state.events.find(e=>e.id===requested.id);
          if(archived.has(requested.id)){
            existing=(await readPage(archived.get(requested.id))).find(r=>r.event.id===requested.id)?.event;
            if(!existing)fail('LIFE_CLOCK_BAD_CHECKPOINT');
          }
          if(existing){
            if(!fields.every(k=>existing[k]===requested[k]))fail('LIFE_CLOCK_EVENT_CONFLICT');
            return structuredClone(existing);
          }
          if(expectedRevision!==state.revision)fail('LIFE_CLOCK_VERSION_CONFLICT');
          let events=state.events;
          const rows=[],index=state.pages??0;
          if(events.length>=CAPACITY){
            for(const event of events){
              if(event.kind!=='physical'||event.status!=='awaiting-execution')continue;
              const receipt=verifiedReceipt?.(event);
              if(receipt?.status==='verified'&&receipt.id===event.id&&receipt.residentId===event.residentId)
                rows.push({event,receipt});
              if(rows.length===128)break;
            }
            if(!rows.length)fail('LIFE_CLOCK_EVENT_CAPACITY');
            await pageFile(index).write({scope,index,rows});
            const done=new Set(rows.map(r=>r.event.id));
            events=events.filter(e=>!done.has(e.id));
          }
          const row={...requested,status:eventStatus(requested,state.gameMinute)};
          await commit({...state,revision:state.revision+1,events:[...events,row],...(rows.length?{pages:index+1}:{})});
          for(const {event} of rows)archived.set(event.id,index);
          return structuredClone(row);
        });
      },
    });
    // Owner/host lifetime, not a viewer connection. No model, world step,
    // external action or payment is initiated here.
    let polling=false;
    if(pollMs>0)timer=setInterval(()=>{
      if(polling)return;
      polling=true;
      enqueue(advance).catch(()=>{fault=true;clearInterval(timer);}).finally(()=>{polling=false;});
    },pollMs);
    try{return await serve(api);}
    finally{closing=true;clearInterval(timer);await tail;}
  });
}
