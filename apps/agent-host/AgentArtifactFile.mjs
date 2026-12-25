import {ownerSnapshotFile} from './OwnerSnapshotFile.mjs';

// Save/load are trusted host operations. The model tool exposes neither this file
// adapter nor artifact.import/export. Never put private snapshots in public worlds.
export function bindAgentArtifactFile(host,{directory,worldId,actorId,principal}) {
  if(typeof host?.dispatch!=='function' || !principal || typeof principal!=='object')
    throw new TypeError('ARTIFACT_BAD_STORE_CONFIG');
  const file=ownerSnapshotFile(directory,{kind:'agent-artifacts',worldId,actorId,maxBytes:1048576});
  const dispatch=(action,args={})=>host.dispatch(principal,{actorId,action,...args});
  let busy=false;
  async function operation(fn) {
    if(busy)throw Object.assign(new Error('ARTIFACT_STORE_BUSY'),{code:'ARTIFACT_STORE_BUSY'});
    busy=true;try{return await fn();}finally{busy=false;}
  }
  return Object.freeze({
    save:()=>operation(async()=>{
      const snapshot=await dispatch('artifact.export');
      await file.write({version:1,worldId,actorId,snapshot});
      return {status:'saved'};
    }),
    load:()=>operation(async()=>{
      await dispatch('artifact.list'); // authenticate before touching files
      const state=await file.read();
      if(state===undefined)return {status:'missing'};
      if(!state || typeof state!=='object' || Object.keys(state).length!==4 ||
          !Object.hasOwn(state,'snapshot') || state.version!==1 || state.worldId!==worldId || state.actorId!==actorId)
        throw Object.assign(new Error('ARTIFACT_BAD_STORE_SCOPE'),{code:'ARTIFACT_BAD_STORE_SCOPE'});
      await dispatch('artifact.import',{snapshot:state.snapshot});
      return {status:'restored'};
    }),
  });
}
