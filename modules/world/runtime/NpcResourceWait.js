import {z} from 'zod';

export const RESOURCE_WAIT_LIMIT=3600;
const id=z.string().min(1).max(128);
export const resourceWaitSchema=z.object({
  reason:z.enum(['actor-reserved','actor-navigating','target-reserved','payload-held','object-settling','joint-busy','worker-busy','worker-cargo']),
  resourceId:id,ownerId:id.optional(),ticks:z.number().int().min(1).max(RESOURCE_WAIT_LIMIT),
  cycle:z.array(id).min(2).max(64).refine(ids=>new Set(ids).size===ids.length).optional()
}).strict();
export const resourceFailure=reason=>reason==='resource-timeout'||reason==='resource-deadlock';
export function advanceResourceWait(previous,blocker){
  return {...blocker,ticks:Math.min(RESOURCE_WAIT_LIMIT,(previous?.ticks??0)+1)};
}
/** Edges only when ALL ready alternatives have the same exclusive owner.
 * Never infer a cycle from a busy worker or an OR-list of candidates. */
export function exclusiveWaitCycles(edges){
  const done=new Set(),cycles=[];
  for(const start of [...edges.keys()].sort()){
    if(done.has(start))continue;
    const path=[],seen=new Map();
    let current=start;
    while(edges.has(current)&&!done.has(current)&&!seen.has(current)){
      seen.set(current,path.length);path.push(current);current=edges.get(current);
    }
    if(seen.has(current)){
      const cycle=path.slice(seen.get(current));
      if(cycle.length>1)cycles.push(cycle.sort());
    }
    for(const id of path)done.add(id);
  }
  return cycles;
}
