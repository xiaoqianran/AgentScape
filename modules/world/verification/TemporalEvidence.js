/** Session-local first-occurrence evidence for a trusted evaluator.
 * Observers must record facts from real world state or events, not commands.
 * Sampling is fixed-tick: sub-tick violations and unobserved facts are not proven.
 */
export class TemporalEvidence {
  constructor({startTick,events}){
    if(!Number.isSafeInteger(startTick)||startTick<0||!Array.isArray(events)||!events.length||events.length>128||
      events.some(x=>typeof x!=='string'||!x.trim())||new Set(events).size!==events.length)throw new TypeError('TEMPORAL_CONTRACT_INVALID');
    this.startTick=startTick;this.lastTick=startTick;this.contiguous=true;
    this.first=new Map(events.map(event=>[event,null]));
  }
  step(tick){
    if(!Number.isSafeInteger(tick)||tick!==this.lastTick+1){this.contiguous=false;return false;}
    this.lastTick=tick;return true;
  }
  invalidate(){this.contiguous=false;}
  record(event,tick){
    if(!this.first.has(event))throw new TypeError('TEMPORAL_EVENT_UNKNOWN');
    if(tick!==this.lastTick){this.contiguous=false;return false;}
    if(this.first.get(event)!==null)return false;
    this.first.set(event,tick);return true;
  }
  at(event){
    if(!this.first.has(event))throw new TypeError('TEMPORAL_EVENT_UNKNOWN');
    return this.first.get(event);
  }
  snapshot(endTick=this.lastTick){
    return {startTick:this.startTick,endTick,lastSampledTick:this.lastTick,
      complete:this.contiguous&&endTick===this.lastTick,first:Object.fromEntries(this.first)};
  }
  evaluate(criteria,endTick){
    if(!Number.isSafeInteger(endTick)||endTick<this.startTick)throw new TypeError('TEMPORAL_END_TICK_INVALID');
    const snapshot=this.snapshot(endTick),ids=new Set();
    if(!Array.isArray(criteria)||!criteria.length||criteria.length>32)throw new TypeError('TEMPORAL_CRITERIA_INVALID');
    const checks=criteria.map(({id,kind,events,allowSameTickAfter=[]})=>{
      if(typeof id!=='string'||!id||ids.has(id)||!['sequence','never'].includes(kind)||!Array.isArray(events)||!events.length||
        new Set(events).size!==events.length||events.some(e=>!this.first.has(e))||
        !Array.isArray(allowSameTickAfter)||allowSameTickAfter.some(e=>kind!=='sequence'||!events.slice(1).includes(e))||
        (kind==='sequence'&&events.length<2))throw new TypeError('TEMPORAL_CRITERION_INVALID');
      ids.add(id);
      const ticks=events.map(event=>this.at(event)),known=ticks.every(Number.isSafeInteger);
      const met=kind==='never'?ticks.every(t=>t===null):known&&ticks.slice(1).every((tick,i)=>
        allowSameTickAfter.includes(events[i+1])?tick>=ticks[i]:tick>ticks[i]);
      const verified=snapshot.complete&&met;
      return {id,kind:'temporal-'+kind,verified,ticks:Object.fromEntries(events.map((event,i)=>[event,ticks[i]])),
        ...(!verified?{reason:!snapshot.complete?'TEMPORAL_COVERAGE_INCOMPLETE':kind==='never'?'FORBIDDEN_EVENT_OBSERVED':!known?'REQUIRED_EVENT_MISSING':'EVENT_ORDER_INVALID'}:{})};
    });
    return {schema:'agentscape.temporal-acceptance.v1',coverage:snapshot,checks};
  }
}
