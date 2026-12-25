// One trusted host/writer per resident pair. A task reference is not a display grant.
import {createHash} from 'node:crypto';
import {z} from 'zod/v4';
import {ownerScopeHash,ownerSnapshotFile} from './OwnerSnapshotFile.mjs';

const limit=32,hash=z.string().regex(/^[a-f0-9]{64}$/),uuid=z.string().uuid();
const verdict=z.enum(['approve','changes-requested']);
const record=z.object({id:uuid,version:hash,status:z.enum(['offered','accepted','declined','cancelled','replied']),
  reply:z.object({frameHash:hash,verdict}).strict().nullable()}).strict()
  .refine(r=>(r.status==='replied')===(r.reply!==null));
const active=r=>r.status==='offered'||r.status==='accepted';
const deny=(code='HOME_REVIEW_FORBIDDEN')=>{throw Object.assign(new Error(code),{code});};
const sameSession=(a,b)=>a.owner===b.owner && a.worldSessionId===b.worldSessionId && a.worldId===b.worldId;

// Roles are existing server-authenticated host bindings, never model-supplied IDs.
// Caller binds both roles to exactly one published-work owner and one independently registered display.
export async function openHomeCollaboration({directory,roles,authorRole,reviewerRole,publication,ownerPrincipal,reviewerDisplay}){
  if(!roles.active(authorRole)||!roles.active(reviewerRole)||!sameSession(authorRole,reviewerRole)||
     authorRole.actorId===reviewerRole.actorId||ownerPrincipal===reviewerDisplay)deny();
  const {worldId,actorId:authorId}=authorRole,reviewerId=reviewerRole.actorId;
  const ownerScope=ownerScopeHash(authorRole.owner,worldId);
  const file=ownerSnapshotFile(directory,{kind:'home-review',worldId:ownerScope,actorId:ownerScopeHash(authorId,reviewerId),maxBytes:16384});
  const schema=z.object({schema:z.literal(1),ownerScope:z.literal(ownerScope),worldId:z.literal(worldId),authorId:z.literal(authorId),
    reviewerId:z.literal(reviewerId),tasks:z.array(record).max(limit)}).strict();
  const restored=await file.read();
  const parsed=restored===undefined?[]:schema.parse(restored).tasks;
  let rows=new Map(parsed.map(r=>[r.id,r]));
  if(rows.size!==parsed.length)deny('HOME_REVIEW_BAD_SNAPSHOT');
  const save=next=>file.write({schema:1,ownerScope,worldId,authorId,reviewerId,tasks:[...next.values()]});
  // No persisted grant or authority. An outstanding assignment expires when its host restarts.
  if(parsed.some(active)){
    for(const r of parsed)if(active(r))rows.set(r.id,{...r,status:'cancelled'});
    await save(rows);
  }
  async function describe(version){
    const receipt=await publication.describe(ownerPrincipal,version);
    if(receipt.worldId!==worldId||receipt.actorId!==authorId||receipt.version!==version)deny();
    return receipt;
  }
  const offeredHere=new Set(),seen=new Map();
  let queue=Promise.resolve();
  const check=role=>{if(!roles.active(role))deny();};
  const both=()=>{check(authorRole);check(reviewerRole);};
  const copy=r=>structuredClone(r);
  const own=(id,reviewer=false)=>{
    const r=rows.get(id);
    if(!r||(reviewer&&!offeredHere.has(id)))deny();
    return r;
  };
  // Serialize ledger commits. The initial review read stays outside the queue so it can be cancelled.
  function change(role,operation){
    const pending=queue.then(async()=>{
      check(role);
      const next=new Map(rows),r=await operation(next);
      check(role);
      if(next.get(r.id)!==r){
        next.set(r.id,r);
        await save(next);
        for(const id of rows.keys())if(!next.has(id)){seen.delete(id);offeredHere.delete(id);}
        rows=next;
      }
      check(role);return copy(r);
    });
    queue=pending.catch(()=>{});return pending;
  }
  const step=(actor,id,from,to)=>change(actor,()=>{
    const r=own(id,actor===reviewerRole);
    if(actor===reviewerRole)both();
    if(r.status===to)return r;
    if(!from.includes(r.status))deny('HOME_REVIEW_WRONG_STATE');
    return {...r,status:to};
  });
  async function capture(id){
    both();const r=own(id,true);
    if(r.status!=='accepted')deny('HOME_REVIEW_WRONG_STATE');
    const frame=await publication.frame(reviewerDisplay,r.version);
    const frameHash=createHash('sha256').update(new Uint8Array(await frame.arrayBuffer())).digest('hex');
    both();if(rows.get(id)!==r)deny('HOME_REVIEW_WRONG_STATE');
    return {r,frame,frameHash};
  }
  return Object.freeze({
    // Host gives only this handle to the author policy.
    author:Object.freeze({
      assertLive:()=>check(authorRole),
      offer:(id,version)=>change(authorRole,async next=>{
        both();uuid.parse(id);hash.parse(version);
        const prev=next.get(id);
        if(prev){if(prev.version!==version)deny('HOME_REVIEW_ID_CONFLICT');return prev;}
        await describe(version);both();
        if(next.size===limit){
          const oldest=[...next.values()].find(r=>!active(r));
          if(!oldest)deny('HOME_REVIEW_LIMIT');next.delete(oldest.id);
        }
        return {id,version,status:'offered',reply:null};
      }).then(r=>{if(active(r))offeredHere.add(r.id);return r;}),
      cancel:id=>step(authorRole,id,['offered','accepted'],'cancelled'),
      history:()=>{check(authorRole);return [...rows.values()].map(copy);},
      async verify(id){
        check(authorRole);const r=own(id);
        if(r.status!=='replied')deny('HOME_REVIEW_WRONG_STATE');
        const current=await describe(r.version);check(authorRole);
        return {verified:current.frameHash===r.reply.frameHash,...copy(r)};
      },
    }),
    // No owner principal, draft access, grant API or file paths reach this handle.
    reviewer:Object.freeze({
      assertLive:both,
      inbox:()=>{both();return [...rows.values()].filter(r=>offeredHere.has(r.id)).map(copy);},
      accept:id=>step(reviewerRole,id,['offered'],'accepted'),
      decline:id=>step(reviewerRole,id,['offered'],'declined'),
      async read(id){
        const {frame,frameHash}=await capture(id);seen.set(id,frameHash);return frame;
      },
      async reply(id,decision){
        both();verdict.parse(decision);
        const r=own(id,true);
        if(r.status==='replied'){
          if(r.reply.verdict!==decision)deny('HOME_REVIEW_ID_CONFLICT');return copy(r);
        }
        if(!seen.has(id))deny('HOME_REVIEW_NOT_READ');
        // A read earlier in the assignment does not perpetuate an expired/revoked display grant.
        return change(reviewerRole,async()=>{
          both();const current=own(id,true);
          if(current.status==='replied' && current.reply.verdict===decision)return current;
          const {frameHash}=await capture(id);
          if(current!==r||seen.get(id)!==frameHash)deny('HOME_REVIEW_WRONG_STATE');
          return {...r,status:'replied',reply:{verdict:decision,frameHash}};
        });
      },
    }),
  });
}
