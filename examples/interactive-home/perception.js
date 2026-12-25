import {createExploration,turnInPlace} from './exploration.js';

// Trusted host adapter. The policy receives only the public view and selects one issued action ID.
const handle = () => crypto.randomUUID();
const stale = () => ({status:'stale',code:'HOME_VIEW_STALE'});
const displayName = item => item.label && item.label !== item.id ? item.label : item.type || 'Object';

function publicInvocations(api,actor,item) {
  if (!item.actionHints?.length) return [];
  let capabilities;
  try { capabilities=api.inspect(item.id,{actor}).capabilities; }
  catch (e) { if (e.code==='OBJECT_NOT_FOUND') return []; throw e; }
  const result=[];
  for(const c of capabilities) {
    if(!['interaction','project-action','world-action'].includes(c.executor)) continue;
    // Native and asset commands check reach in the solver. A project callback may not.
    if(c.executor==='project-action') {
      const elevation=item.elevationDegrees*Math.PI/180;
      // Horizontal reach is independent of how low the target is. A separate
      // vertical bound avoids offering actions on fixtures far above/below us.
      if(!(item.distance*Math.cos(elevation)<=2.1 && Math.abs(item.distance*Math.sin(elevation))<=1.9)) continue;
    }
    if(c.available!==true && !(c.canApproach && c.executor!=='project-action')) continue;
    const hint=item.actionHints.find(h=>h.name===c.name && h.source===c.source);
    if(!hint) continue;
    const p=c.parameters||{};
    // No raw argument channel, arbitrary enums, hidden IDs, or inferred input values.
    // Only parameter-free commands and surfaces disclosed by actor perception are supported.
    const surfaces=c.name==='place' ? (hint.surfaceIds??[]) : [];
    if(!surfaces.length && (p.required?.length || Object.entries(p).some(([k,v])=>v?.required===true && !(k==='partName'&&c.partName)) ||
      ['push','drag','rotate','slide','rotateJoint','place'].includes(c.name))) continue;
    for(const surface of surfaces.length?surfaces:[null]) {
      const part=c.partName;
      result.push({verb:c.name,source:c.source,...(part?{part}:{}),...(surface?{surface}:{}),
        ready:c.available===true?'now':'after-approach'});
    }
  }
  return result;
}

export function createHomePerception({api,actor,places=[],world=null}) {
  if(!api || typeof actor!=='string' || !actor.trim()) throw Error('HOME_ACTOR_REQUIRED');
  const map=places.map(({label,position})=>{
    if(!label || !Array.isArray(position) || position.length!==3 || !position.every(Number.isFinite))
      throw Error('HOME_MAP_INVALID');
    return {label,position:[...position]};
  });
  const exploration=createExploration(map);
  let revision=0,sceneRevision,issued=new Map(),busy=false;
  const capture=()=>{
    const view=api.observeAgents({actorIds:[actor],view:'actor'}).observations[0];
    if(view?.actorId!==actor || view.status!=='observed' || view.view!=='actor') throw Error('HOME_ACTOR_VIEW_UNAVAILABLE');
    return view;
  };
  function observe({signal}={}) {
    signal?.throwIfAborted();
    issued.clear(); revision++;
    if(busy) throw Error('HOME_ACTION_IN_FLIGHT');
    sceneRevision=api.getRevision();
    const view=capture(),actions=[],objects=[];
    const issue=(pub,privateData)=>{const id=handle(); issued.set(id,privateData); actions.push({...pub,id});};
    if(world && api.getLifecycleState()==='ready' && !view.heldObject) for(const direction of ['left','right'])
      issue({verb:'look',direction,label:'Look '+direction+' (90°)'},{direction,origin:view.origin,forward:view.forward});
    for(const {label,position} of map) issue({verb:'navigate',label:'Navigate: '+label,targetLabel:label},{position});
    for(const item of view.observations.filter(o=>o.visibility==='visible')) {
      const targetLabel=displayName(item),targetHandle=handle(),target=item.id;
      objects.push({handle:targetHandle,label:targetLabel,type:item.type,distance:item.distance,bearingDegrees:item.bearingDegrees});
      issue({verb:'approach',targetHandle,targetLabel,label:'Approach: '+targetLabel},{target,approach:true});
      for(const cap of publicInvocations(api,actor,item)) {
        const {source,...publicCap}=cap;
        issue({...publicCap,targetHandle,targetLabel,label:[cap.verb,targetLabel,cap.part,cap.surface].filter(Boolean).join(' · ')},
          {target,cap});
      }
    }
    return {revision,objects,actions,holding:Boolean(view.heldObject),exploration:exploration(view)};
  }

  async function act({action,expectedRevision,signal}={}) {
    if(signal?.aborted) return {status:'rejected',code:'HOME_CANCELLED'};
    if(busy || expectedRevision!==revision || sceneRevision!==api.getRevision()) return stale();
    const grant=issued.get(action?.id);
    if(!grant) return {status:'rejected',code:'HOME_ACTION_NOT_OFFERED'};
    // Consume the entire menu before dispatch. Parallel/replayed writes cannot reuse it.
    issued.clear(); busy=true;
    try {
      const view=capture();
      if(grant.direction){
        if(api.getLifecycleState()!=='ready')return {status:'rejected',code:'HOME_SCENE_BUSY'};
        if(Math.hypot(...grant.origin.map((v,i)=>v-view.origin[i]))>.05 ||
          grant.forward[0]*view.forward[0]+grant.forward[2]*view.forward[2]<.999)return stale();
        return turnInPlace(world,actor,view,grant.direction,capture);
      }
      let command;
      if(grant.position) command={action:'navigate',position:grant.position};
      else {
        const item=view.observations.find(o=>o.id===grant.target && o.visibility==='visible');
        if(!item) return stale();
        if(grant.approach) {
          const [x,,z]=item.position,dx=view.origin[0]-x,dz=view.origin[2]-z,r=Math.hypot(dx,dz);
          if(r<.05) return {status:'rejected',code:'HOME_NO_APPROACH_BEARING'};
          // Keep callback and carryable targets in the actor's vertical FOV.
          // Other objects (e.g. desks) retain their near-object approach distance;
          // selecting an interaction still runs its own reach/solver checks.
          const preserveView=item.actionHints?.some(h=>h.source==='project'||
            h.source==='native-physics'&&h.name==='pickup');
          const halfFov=(view.fieldOfView.verticalDegrees/2)*Math.PI/180;
          const vertical=Math.abs(view.eye[1]-item.position[1]);
          const visibleStandOff=preserveView?vertical/Math.tan(halfFov)+.28:1.15;
          const d=Math.min(r,Math.max(1.15,visibleStandOff))/r;
          command={action:'navigate',position:[x+dx*d,view.origin[1],z+dz*d]};
        } else {
          const cap=grant.cap;
          if(!publicInvocations(api,actor,item).some(c=>c.verb===cap.verb&&c.source===cap.source&&c.part===cap.part&&c.surface===cap.surface)) return stale();
          command={action:'invoke',target:item.id,name:cap.verb,source:cap.source,
            ...(cap.part?{partName:cap.part}:{}),args:cap.surface?{surfaceId:cap.surface}:{}};
        }
      }
      const job=api.interact({...command,actor},{expectedRevision:sceneRevision});
      const cancel=()=>api.cancelJob(job.id);
      signal?.addEventListener('abort',cancel,{once:true});
      try {
        if(signal?.aborted) cancel();
        const end=await api.waitJob(job.id);
        if(end.status==='succeeded'&&end.result?.verification?.status==='verified') return {status:'applied'};
        return {status:end.result?.mutation==='none'?'rejected':'unknown',code:'HOME_ACTION_NOT_VERIFIED'};
      } finally { signal?.removeEventListener('abort',cancel); }
    } catch(e) {
      return e.code==='REVISION_CONFLICT'?stale():{status:'unknown',code:'HOME_ACTION_OUTCOME_UNKNOWN'};
    } finally {busy=false;}
  }
  return Object.freeze({observe,act});
}
