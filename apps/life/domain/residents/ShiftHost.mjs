// Trusted supervisor only. No public listener, wire-supplied principal, or background frame loop.
import {setImmediate as yieldTurn} from 'node:timers/promises';
import * as z from 'zod/v4';
import {openScene} from '../../../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../../../application/scene/ScenePackage.js';
import {ownerSnapshotFile,ownerScopeHash} from '../../../agent-host/OwnerSnapshotFile.mjs';
import {actorId,createDistrictProject,residentIds,destinations} from '../../district.js';
import {withResidentClock} from './ResidentClock.mjs';

const SHIFT='Studio opening shift', BREAK='Home break arrival', MEETING='Studio rendezvous';
const labels=Object.freeze({shift:SHIFT,break:BREAK,meeting:MEETING});
const positions=[[13.3,0,.7],[14.7,0,.7]], home=[[-7.6,0,.7],[-6.4,0,.7]];
const vec=z.tuple([z.number(),z.number(),z.number()]);
const base={id:z.string(),residentId:z.enum(residentIds)};
const receipt=z.discriminatedUnion('status',[
  z.strictObject({...base,status:z.literal('started')}),
  z.strictObject({...base,status:z.literal('unknown')}),
  z.strictObject({...base,status:z.literal('verified'),jobId:z.string(),position:vec,steps:z.int().positive(),peer:z.strictObject({residentId:z.enum(residentIds),position:vec,jobId:z.string()}).optional()})
]);
const destination=Object.fromEntries(destinations.map(([id,,position])=>[id,position]));
const playerRequest=z.discriminatedUnion('status',[
  z.strictObject({id:z.uuid(),place:z.enum(Object.keys(destination)),status:z.literal('started')}),
  z.strictObject({id:z.uuid(),place:z.enum(Object.keys(destination)),status:z.literal('unknown')}),
  z.strictObject({id:z.uuid(),place:z.enum(Object.keys(destination)),status:z.literal('verified'),jobId:z.string(),position:vec,steps:z.int().positive()})
]);
const fileShape=z.strictObject({schema:z.literal('agentscape.life-shifts.v1'),scope:z.string(),bundle:z.object({}).passthrough(),receipts:z.array(receipt).max(256),playerRequests:z.array(playerRequest).max(256).optional()});
const fail=code=>{throw Object.assign(new Error(code),{code});};
const isShift=e=>e.kind==='physical'&&Object.values(labels).includes(e.label)&&residentIds.includes(e.residentId);

const near=(position,target)=>Math.hypot(position[0]-target[0],position[2]-target[2])<=.35&&
  Math.abs(position[1]-target[1])<=1.25;
const spot=(id,label)=>(label===BREAK?home:positions)[residentIds.indexOf(id)];

async function navigate(scene,residentId,target,maxSteps){
  const {id}=scene.interactActor({actor:residentId,action:'navigate',position:[...target]});
  let done,steps=0;
  scene.waitJob(id).then(job=>{done={job};},error=>{done={error};});
  try{
    while(!done&&steps<maxSteps){
      scene.step();if(++steps%12===0)await yieldTurn();else await Promise.resolve();
    }
    if(!done)fail('LIFE_SHIFT_STEP_LIMIT');
  }finally{
    if(!done&&scene.getLifecycleState()==='executing'){
      scene.cancelJob(id);
      // Only this host's job exists. Drain cooperative cancellation so close
      // does not race the actor cohort's rollback/release of its mutation lane.
      for(let i=0;!done&&scene.getLifecycleState()==='executing'&&i<240;i++){
        scene.step();await yieldTurn();
      }
      if(scene.getLifecycleState()==='executing')fail('LIFE_SHIFT_CANCEL_UNSETTLED');
    }
  }
  if(done?.error)throw done.error;
  if(done?.job?.result?.verification?.status!=='verified')fail('LIFE_SHIFT_UNVERIFIED');
  const position=scene.inspectPhysics({id:residentId}).position;
  if(!near(position,target))fail('LIFE_SHIFT_NOT_ARRIVED');
  return {residentId,jobId:id,position:[...position],steps};
}

async function arrive(scene,event,maxSteps){
  const a=await navigate(scene,event.residentId,spot(event.residentId,event.label),maxSteps);
  let peer,steps=a.steps,position=a.position;
  if(event.label===MEETING){
    const other=residentIds.find(id=>id!==event.residentId);
    const b=await navigate(scene,other,spot(other,event.label),maxSteps);
    position=[...scene.inspectPhysics({id:event.residentId}).position];
    if(!near(position,spot(event.residentId,event.label))||
        !near(b.position,spot(other,event.label)))fail('LIFE_SHIFT_NOT_TOGETHER');
    peer={residentId:other,position:b.position,jobId:b.jobId};steps+=b.steps;
  }
  return {id:event.id,residentId:event.residentId,status:'verified',jobId:a.jobId,position,steps,...(peer?{peer}:{})};
}

// The clock's existing OS lock covers both calendar and world for this entire invocation.
// Grants are authenticated, in-process, read-only object identities; never put them in a save.
export async function withResidentShiftHost(options,serve){
  const {principal,directory,worldId,ownerId,grants=new Map(),playerPrincipal=null,pollMs=60000,maxSteps=6000}=options;
  const readers=new Map(grants);
  if(playerPrincipal!==null&&(typeof playerPrincipal!=='object'||playerPrincipal===principal||readers.has(playerPrincipal))||
      [...readers].some(([key,id])=>key===principal||!key||typeof key!=='object'||!residentIds.includes(id))||
      !Number.isSafeInteger(pollMs)||pollMs<1||pollMs>2147483647||
      !Number.isSafeInteger(maxSteps)||maxSteps<1||maxSteps>6000)fail('LIFE_SHIFT_CONFIG');
  const scope=ownerScopeHash(worldId,ownerId);
  const disk=ownerSnapshotFile(directory,{kind:'life-resident-shifts',worldId,actorId:ownerId,maxBytes:1048576});
  return withResidentClock({...options,pollMs:0},async clock=>{
    let record=await disk.read();
    if(record===undefined&&clock.restored)fail('LIFE_SHIFT_MISSING_CHECKPOINT');
    if(record!==undefined){
      const events=clock.observe(principal).events.filter(isShift);
      if(!fileShape.safeParse(record).success||record.scope!==scope||
          new Set(record.receipts.map(r=>r.id)).size!==record.receipts.length||
          record.receipts.some(r=>!events.some(e=>e.id===r.id&&e.residentId===r.residentId&&
            (r.status!=='verified'||near(r.position,spot(r.residentId,e.label))&&Boolean(r.peer)===(e.label===MEETING)&&
              (!r.peer||r.peer.residentId!==r.residentId&&near(r.peer.position,spot(r.peer.residentId,e.label)))))))
        fail('LIFE_SHIFT_BAD_CHECKPOINT');
      const actions=record.playerRequests??[];
      if(new Set(actions.map(r=>r.id)).size!==actions.length||actions.some(r=>r.status==='verified'&&!near(r.position,destination[r.place])))fail('LIFE_SHIFT_BAD_CHECKPOINT');
    }
    const scene=record?await openScenePackage(record.bundle):await openScene({project:createDistrictProject()});
    let tail=Promise.resolve(),closed=false,fault=false,timer,sequence=0;
    const persist=async next=>{await disk.write(next);record=next;sequence++;};
    const committedPositions=()=>Object.fromEntries([actorId,...residentIds].map(id=>[id,[...scene.inspectPhysics({id}).position]]));
    let poses;
    try{
      if(!record)await persist({schema:'agentscape.life-shifts.v1',scope,bundle:(await scene.save()).value,receipts:[]});
      else if(record.receipts.some(r=>r.status==='started')||record.playerRequests?.some(r=>r.status==='started')){
        const recover=rows=>rows.map(r=>r.status==='started'?{...r,status:'unknown'}:r);
        await persist({...record,receipts:recover(record.receipts),...(record.playerRequests?{playerRequests:recover(record.playerRequests)}:{})});
      }
      poses=committedPositions();
      const authorize=(p,write=false)=>{
        if(closed||p!==principal&&(write||!readers.has(p)&&!(playerPrincipal&&p===playerPrincipal)))fail('LIFE_SHIFT_FORBIDDEN');
      };
      const enqueue=fn=>{
        if(closed)fail('LIFE_SHIFT_CLOSED');
        const work=tail.then(()=>{if(fault)fail('LIFE_SHIFT_REOPEN_REQUIRED');return fn();});
        tail=work.catch(()=>{});return work;
      };
      const observe=p=>{
        authorize(p);
        const v=clock.observe(principal),allow=id=>p===principal||id===readers.get(p);
        if(playerPrincipal&&p===playerPrincipal)return structuredClone({epoch:v.epoch,sequence,gameMinute:v.gameMinute,
          fault:fault||v.fault,positions:poses,playerVersion:(record.playerRequests??[]).length,playerRequests:record.playerRequests??[]});
        const events=v.events.filter(isShift);
        const complete=record.receipts.filter(r=>r.status==='verified');
        const label=r=>events.find(e=>e.id===r.id).label;
        const activity=Object.fromEntries(residentIds.filter(allow).map(id=>[id,{
          homeBreaks:complete.filter(r=>r.residentId===id&&label(r)===BREAK).map(r=>r.id),
          studioShifts:complete.filter(r=>r.residentId===id&&label(r)===SHIFT).map(r=>r.id),
          meetings:complete.filter(r=>label(r)===MEETING&&(r.residentId===id||r.peer.residentId===id))
            .map(r=>({id:r.id,peer:r.residentId===id?r.peer.residentId:r.residentId}))
        }]));
        return structuredClone({epoch:v.epoch,sequence,gameMinute:v.gameMinute,revision:v.revision,fault:fault||v.fault,
          events:events.filter(e=>allow(e.residentId)),
          receipts:record.receipts.filter(r=>allow(r.residentId)).map(r=>{
            if(p===principal)return r;
            const {peer,...own}=r;return own;
          }),
          activity,positions:Object.fromEntries(Object.entries(poses).filter(([id])=>allow(id)))});
      };
      async function wake(){
        const v=await clock.tick(principal);
        const event=v.events.find(e=>isShift(e)&&e.status==='awaiting-execution'&&!record.receipts.some(r=>r.id===e.id));
        if(!event)return;
        const started={id:event.id,residentId:event.residentId,status:'started'};
        try{
          await persist({...record,receipts:[...record.receipts,started]});
          const result=await arrive(scene,event,maxSteps),nextPoses=committedPositions();
          await persist({...record,bundle:(await scene.save()).value,receipts:[...record.receipts.slice(0,-1),result]});
          poses=nextPoses;
        }catch(error){fault=true;clearInterval(timer);throw error;}
      }
      const api=Object.freeze({observe,
        walk(p,input){
          if(!playerPrincipal||p!==playerPrincipal||closed)fail('LIFE_PLAYER_FORBIDDEN');
          const {id,epoch,expectedVersion,place}=z.strictObject({id:z.uuid(),epoch:z.uuid(),expectedVersion:z.int().nonnegative(),place:z.enum(Object.keys(destination))}).parse(input);
          return enqueue(async()=>{
            if(epoch!==clock.observe(principal).epoch)fail('LIFE_PLAYER_STALE_SESSION');
            const rows=record.playerRequests??[];
            const previous=rows.find(r=>r.id===id);
            if(previous){if(previous.place!==place)fail('LIFE_PLAYER_REQUEST_CONFLICT');return structuredClone(previous);}
            if(rows.length!==expectedVersion)fail('LIFE_PLAYER_VERSION_CONFLICT');
            if(rows.length>=256)fail('LIFE_PLAYER_CAPACITY');
            const started={id,place,status:'started'};
            try{
              await persist({...record,playerRequests:[...rows,started]});
              const {jobId,position,steps}=await navigate(scene,actorId,destination[place],maxSteps);
              const result={...started,status:'verified',jobId,position,steps},nextPoses=committedPositions();
              await persist({...record,bundle:(await scene.save()).value,playerRequests:[...rows,result]});
              poses=nextPoses;return structuredClone(result);
            }catch(error){fault=true;clearInterval(timer);throw error;}
          });
        },
        schedule(p,{epoch,expectedRevision,id,residentId,dueMinute,activity='shift'}={}){
          authorize(p,true);
          if(!residentIds.includes(residentId))fail('LIFE_SHIFT_BAD_RESIDENT');
          if(typeof activity!=='string'||!Object.hasOwn(labels,activity))fail('LIFE_SHIFT_BAD_ACTIVITY');
          return enqueue(()=>clock.schedule(principal,{epoch,expectedRevision,event:{id,residentId,dueMinute,kind:'physical',label:labels[activity]}}));
        },
        wake(p){authorize(p,true);return enqueue(wake);}
      });
      // One bounded wake per interval; never replay missed frames, AI calls or world effects.
      let pending=false;
      timer=setInterval(()=>{if(pending||fault)return;pending=true;
        enqueue(wake).catch(()=>{fault=true;clearInterval(timer);}).finally(()=>{pending=false;});
      },pollMs);
      return await serve(api);
    }finally{closed=true;clearInterval(timer);await tail;scene.close();}
  });
}
