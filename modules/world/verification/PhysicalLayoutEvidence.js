// Layout claims use the loaded collider configuration, not visual bounds or
// reconstructed manifest poses. The backend owns all geometric computations.
export function physicalLayoutEvidence(physics, ids, {ignorePair=()=>false, toleranceM=.005}={}) {
  const required=[...ids];
  if(!required.length) return {status:'not-required',penetrations:[],unknown:[]};
  const penetrations=new Map(), unknown=new Map();
  const backend=physics?.backend;
  const unverified=object=>({object,other:null,reason:'COLLIDER_EVIDENCE_UNAVAILABLE'});
  const noteUnknown=(object,other,reason)=>{
    const key=JSON.stringify([object,other].sort());
    if(!unknown.has(key))unknown.set(key,{object,other,reason});
  };
  if(!physics?.world || !backend?.hasCapability?.('collision') || !backend.hasCapability('scene-query') ||
    typeof backend.layoutPenetrationEvidence!=='function')
    return {status:'not-verified',penetrations:[],unknown:required.map(unverified)};
  backend.syncSceneQueries(physics.world);
  for(const object of required){
    const entry=physics.entries.get(object);
    const bodies=entry?.body?[entry.body,...[...entry.parts.values()].map(part=>part.body)]:[];
    const sources=bodies.flatMap(body=>backend.colliders(body));
    if(!sources.length){noteUnknown(object,null,'COLLIDER_EVIDENCE_UNAVAILABLE');continue;}
    for(const source of sources){
      const sourceKey=backend.colliderKey(source),owner=physics.provenanceOfCollider(source);
      const sourceRuntime=physics.colliderRuntime.get(sourceKey);
      if(!owner||!sourceRuntime){noteUnknown(object,null,'COLLIDER_PROVENANCE_UNAVAILABLE');continue;}
      if(sourceRuntime.sensor)continue;
      const predicate=other=>{
        const target=physics.provenanceOfCollider(other);
        const targetRuntime=physics.colliderRuntime.get(backend.colliderKey(other));
        if(target?.kind==='object'&&(target.objectId===object||ignorePair(object,target.objectId)))return false;
        if(!targetRuntime||!target){noteUnknown(object,target?.objectId??null,'COLLIDER_PROVENANCE_UNAVAILABLE');return false;}
        return !targetRuntime.sensor&&physics._collisionPairAllowed(sourceRuntime,targetRuntime);
      };
      const evidence=backend.layoutPenetrationEvidence(physics.world,source,predicate);
      if(!Array.isArray(evidence)){noteUnknown(object,null,'COLLIDER_EVIDENCE_UNAVAILABLE');continue;}
      for(const hit of evidence){
        const target=physics.provenanceOfCollider(hit.other);
        const other=target?.kind==='object'?target.objectId:target?.kind==='environment'?'$environment':null;
        if(!other||!Number.isFinite(hit.distance)){
          noteUnknown(object,other,'COLLIDER_PAIR_NOT_VERIFIED');continue;
        }
        const depthM=-hit.distance;
        if(depthM<=toleranceM)continue;
        const key=JSON.stringify([object,other].sort());
        const previous=penetrations.get(key);
        if(!previous||previous.depthM<depthM)penetrations.set(key,{object,other,sourcePart:owner.partName??null,targetPart:target.partName??null,
          ...(target.kind==='environment'?{environmentId:target.environmentId}:{}),depthM,toleranceM});
      }
    }
  }
  return {status:unknown.size?'not-verified':'verified',penetrations:[...penetrations.values()],unknown:[...unknown.values()]};
}
