const defaultError=kind=> {
  const code='FIXED_ACTION_'+kind.replaceAll('-','_').toUpperCase();
  return Object.assign(new Error(code),{code});
};
const noop=()=>{};
const leaseIsCurrent=release=>{
  try{return release.isCurrent?.()!==false;}catch{return false;}
};

// Owns execution, not verification. Solver code remains in the caller and
// must explicitly finish the exact job; a tick or a completed lease proves
// nothing about the result of the physical action.
export function createFixedStepAction({
  reserveMovement, onCancel, error=defaultError, maxTicks=3600, maxSeconds=60
}={}) {
  if(!Number.isSafeInteger(maxTicks)||maxTicks<1||!Number.isFinite(maxSeconds)||maxSeconds<=0||
    (reserveMovement!=null&&typeof reserveMovement!=='function')||
    (onCancel!=null&&typeof onCancel!=='function')||typeof error!=='function')
    throw new TypeError('Invalid fixed-step action configuration');
  const fail=kind=>error(kind)??defaultError(kind);
  let current=null,held=null,closed=false,starting=false;

  function finish(job,{error:failure,value,retain=false}={}) {
    const running=current;
    if(!running||running.job!==job)return false;
    current=null;
    job.signal?.removeEventListener('abort',running.abort);
    const leaseCurrent=leaseIsCurrent(running.release);
    failure=running.failure??failure??(leaseCurrent?null:fail('movement'));
    if(failure!=null&&retain&&!closed&&leaseCurrent)held={job,release:running.release};
    else {
      try{running.release();}
      catch(releaseFailure){failure??=releaseFailure;}
    }
    if(failure!=null)running.reject(failure);
    else running.resolve(value);
    return true;
  }

  function stop(running,failure) {
    if(current!==running||running.failure!=null)return;
    running.failure=failure;
    let retain=false;
    try{
      // A reused actor ID no longer denotes the object that accepted the
      // action. Never call device cleanup that could move the replacement.
      if(leaseIsCurrent(running.release))onCancel?.(running.job,failure);
    }catch(cleanupError){
      running.job.stopError=cleanupError;
      retain=true;
    }finally{finish(running.job,{error:failure,retain});}
  }

  function begin(actor,state,{signal,recovering=false}={}) {
    if(signal?.aborted)throw fail('cancelled');
    if(closed)throw fail('unavailable');
    if(current||starting||(!recovering&&held))throw fail('occupied');
    if(recovering&&(!held||held.job.actor!==actor))throw fail('recovery');
    if(recovering&&!leaseIsCurrent(held.release)){
      releaseRetained(actor);
      throw fail('movement');
    }
    if(typeof actor!=='string'||!actor||!state||typeof state!=='object'||Array.isArray(state))
      throw new TypeError('Actor and fixed-step action state required');
    const owner=recovering?held.job.owner:Symbol('fixed-step action');
    // Copy before acquiring: a failing state getter must not leak a lease.
    const clock={ticks:0,seconds:0,lastTick:null};
    const job={...state,get actor(){return actor;},get owner(){return owner;},get signal(){return signal;},
      get recovering(){return recovering;},get fixedStep(){return {...clock};}};
    starting=true;
    let release;
    try {
      release=recovering?held.release:reserveMovement?reserveMovement(actor,owner):noop;
      if(typeof release!=='function')throw fail('movement');
      if(closed||signal?.aborted){
        if(!recovering)release();
        throw fail(signal?.aborted?'cancelled':'unavailable');
      }
      if(recovering)held=null;
      return new Promise((resolve,reject)=>{
        const running={job,clock,release,resolve,reject,failure:null};
        running.abort=()=>stop(running,fail('cancelled'));
        current=running;
        signal?.addEventListener('abort',running.abort,{once:true});
      });
    }finally{starting=false;}
  }

  function step(dt,tick,run) {
    const running=current;
    if(!running||closed||running.failure!=null)return false;
    const {job,clock}=running;
    if(!leaseIsCurrent(running.release)){stop(running,fail('movement'));return false;}
    if(job.signal?.aborted){stop(running,fail('cancelled'));return false;}
    if(typeof run!=='function'||!Number.isFinite(dt)||dt<=0||
      (tick!=null&&(!Number.isSafeInteger(tick)||tick<0||(clock.lastTick!=null&&tick<=clock.lastTick)))){
      stop(running,fail('invalid-step'));
      return false;
    }
    if(clock.ticks>=maxTicks||clock.seconds+dt>maxSeconds+1e-9){
      stop(running,fail('timeout'));
      return false;
    }
    clock.ticks++;
    clock.seconds+=dt;
    if(tick!=null)clock.lastTick=tick;
    try {
      const result=run(job,dt,tick);
      if(typeof result?.then==='function'){
        Promise.resolve(result).catch(noop);
        stop(running,fail('invalid-step'));
        return false;
      }
    } catch(failure) {
      stop(running,failure??fail('invalid-step'));
      return false;
    }
    return true;
  }

  function releaseRetained(actor) {
    if(!held||held.job.actor!==actor)return false;
    const {release}=held;
    held=null;
    release();
    return true;
  }

  function dispose() {
    if(closed)return;
    closed=true;
    try{if(current)stop(current,fail('disposed'));}
    finally{if(held)releaseRetained(held.job.actor);}
  }

  return {begin,step,finish,releaseRetained,dispose,
    get active(){return current?.job??null;},
    get retained(){return held?.job??null;},
    get disposed(){return closed;}
  };
}
