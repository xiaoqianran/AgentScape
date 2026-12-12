import {setTimeout as delay} from 'node:timers/promises';

// SessionManager serializes mutations. A waiting request retains its requestId
// and the original deadline. Never retry a command after it has started.
export class ActionBudget {
  #limit=256;
  #unlimited;
  #used=0;
  #total=0;
  #waits=0;
  #last;
  #interval;
  #now;
  constructor({renewable=false,unlimited=false,now=()=>performance.now()}={}){
    this.#unlimited=unlimited;
    this.#interval=renewable?100:0;
    this.#now=now;
    this.#last=now();
  }
  #refresh(){
    if(!this.#interval)return;
    const now=this.#now();
    const earned=Math.floor((now-this.#last)/this.#interval);
    if(earned>0){
      this.#used=Math.max(0,this.#used-earned);
      this.#last+=earned*this.#interval;
    }
    if(!this.#used)this.#last=now;
  }
  snapshot(){
    if(this.#unlimited)return {mode:'unlimited',limit:null,remaining:null,used:this.#total,totalUsed:this.#total,waitCount:0,refillMs:0};
    this.#refresh();
    const remaining=this.#limit-this.#used;
    const next=this.#interval&&remaining===0?Math.max(1,Math.ceil(this.#last+this.#interval-this.#now())):0;
    return {limit:this.#limit,used:this.#used,remaining,totalUsed:this.#total,
      mode:this.#interval?'renewable':'fixed',refillMs:this.#interval,waitCount:this.#waits,
      ...(next?{retryAfterMs:next}:{}),
      ...(remaining<=8?{advice:this.#interval?'Automatic refill. Keep the same session and await the current request.':
        'Fixed limit. Finish held transfers and use scene_save at a stable boundary before starting another task.'}:{})};
  }
  async acquire(signal){
    if(this.#unlimited){
      if(signal?.aborted)throw new Error('ACTION_CANCELLED');
      this.#total++;
      return;
    }
    let waiting=false;
    for(;;){
      if(signal?.aborted)throw new Error('ACTION_CANCELLED');
      const budget=this.snapshot();
      if(budget.remaining){
        this.#used++;
        this.#total++;
        return;
      }
      if(!this.#interval)throw new Error('ACTION_BUDGET_EXHAUSTED');
      if(!waiting)this.#waits++;
      waiting=true;
      try{await delay(budget.retryAfterMs,undefined,{signal})}
      catch(error){if(signal?.aborted)throw new Error('ACTION_CANCELLED');throw error}
    }
  }
}
