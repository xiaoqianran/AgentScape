export function installCloudSeat(scene,actor,status){
  let seated=false;
  globalThis.lifeCloudStep=async action=>{
    const position=action==='arrive'?[14,0,-.45]:action==='leave'?[-11,0,3.3]:null;
    if(position&&!seated){
      const job=await scene.waitJob(scene.interactActor({actor,action:'navigate',position}).id);
      if(job.result?.verification?.status!=='verified')throw Error('Walk failed '+JSON.stringify(job.result?.diagnostics));
    }
    const p=scene.actors().agents.find(a=>a.id===actor)?.position;
    if(action==='sit'){
      if(!p||Math.hypot(p[0]-14,p[2]+.45)>.65)throw Error('Desk out of reach');
      seated=true;
    }
    if(action==='stand')seated=false;
    status('居民 A · '+({arrive:'抵达工作室',sit:'入座创作',stand:'完成工作',leave:'离开工作室'}[action]||action));
    return {position:p,seated};
  };
}
