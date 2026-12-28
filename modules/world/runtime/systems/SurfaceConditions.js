import {worldProvenanceEpoch,identifyWorldEvidenceSubject,recordWorldEvidence} from '../WorldProvenance.js';

// Optional per-instance moisture. No changes to shared material definitions.
export function attachSurfaceConditions(world, surfaces, {isActive=()=>true, exposureOf=(_id,exposed)=>exposed,exposureEvidenceOf}={}) {
  const state = new Map(surfaces.map(({ id, wetness = 0, exposed = true }) => {
    if (!id || !Number.isFinite(wetness) || wetness < 0 || wetness > 1)
      throw new RangeError('Invalid surface');
    return [id, { wetness, exposed }];
  }));
  const intervals=new Map();
  let epoch=null;
  function flush(track){
    const p=track?.pending;if(!p)return;track.pending=null;
    const exposure=recordWorldEvidence(world,{kind:'surface.exposure',subject:p.subject,related:p.blocker?[p.blocker]:[],
      evidence:{startTick:p.startTick,endTick:p.endTick,samples:p.samples,first:p.first,last:p.last}});
    track.previous=recordWorldEvidence(world,{kind:'surface.moisture',subject:p.subject,
      parents:[exposure,track.previous].filter(Boolean),evidence:{formula:'surface-conditions-v1',startTick:p.startTick,endTick:p.endTick,
      samples:p.samples,before:p.before,after:p.after,uptakeRange:p.uptakeRange,dryingRange:p.dryingRange}});
  }
  function sample(id,exposure,before,after,uptake,drying){
    const subject=identifyWorldEvidenceSubject(world,id);if(!subject)return;
    const blocker=exposure?.hit?.id?identifyWorldEvidenceSubject(world,exposure.hit.id):null,tick=world.simulation.tick;
    const key=JSON.stringify([subject,exposure?.kind,exposure?.exposed,blocker,exposure?.hit?.provenance]);
    let track=intervals.get(id);
    if(track&&track.subject.incarnation!==subject.incarnation){flush(track);track=null;}
    if(!track){track={subject,key:null,previous:null,pending:null};intervals.set(id,track);}
    const changed=track.key!==key;
    if(changed){flush(track);track.key=key;}
    if(!exposure){
      if(changed)recordWorldEvidence(world,{kind:'surface.sample-unavailable',subject,evidence:{tick}});
      track.previous=null;return;
    }
    const p=track.pending??={subject,blocker,startTick:tick,endTick:tick,samples:0,first:exposure,last:exposure,before,after,
      uptakeRange:[uptake,uptake],dryingRange:[drying,drying]};
    p.endTick=tick;p.samples++;p.last=exposure;p.after=after;
    for(const [range,value] of [[p.uptakeRange,uptake],[p.dryingRange,drying]]){range[0]=Math.min(range[0],value);range[1]=Math.max(range[1],value);}
    if(changed||p.samples>=60)flush(track);
  }
  const unsubscribe = world.simulation.subscribeStep(dt => {
    const currentEpoch=worldProvenanceEpoch(world);
    if(epoch!==currentEpoch){intervals.clear();epoch=currentEpoch;}
    const env = world.timeline.environmentState();
    const rain = ['rain', 'storm'].includes(env.weather) ? env.precipitation ?? 1 : 0;
    const wind = Math.hypot(...(env.wind ?? [0, 0, 0]));
    for (const [id, surface] of state) {
      if(!isActive(id)){
        const track=intervals.get(id);if(track){flush(track);intervals.delete(id);}continue;
      }
      const observed=epoch&&exposureEvidenceOf?exposureEvidenceOf(id,surface.exposed):null;
      const exposed=epoch&&exposureEvidenceOf?observed?.exposed:exposureOf(id,surface.exposed);
      // An unavailable physical exposure sample must not invent a wet/dry result.
      if(typeof exposed!=='boolean'){if(epoch)sample(id,null);continue;}
      const kelvin = world.thermal?.readState(id)?.temperatureK;
      const celsius = kelvin == null ? env.temperatureC ?? 20 : kelvin - 273.15;
      const drying = (1 - (env.humidity ?? 0.5)) * (1 + wind / 5)
        * Math.max(0.1, 1 + (celsius - 20) / 30) / 120;
      const uptake = exposed ? rain / 20 : 0;
      const rate = uptake + drying;
      const before=surface.wetness;
      if (rate > 0) surface.wetness += (uptake / rate - surface.wetness) * -Math.expm1(-rate * dt);
      if(epoch)sample(id,observed??{kind:'configured',exposed},before,surface.wetness,uptake,drying);
    }
  });
  return {
    wetnessOf: p => {const id=p.objectId??p.environmentId;return isActive(id)?state.get(id)?.wetness??0:0;},
    snapshot: () => Array.from(state, ([id, surface]) => ({ id, ...surface })),
    dispose(){
      unsubscribe();
      if(epoch&&epoch===worldProvenanceEpoch(world))for(const track of intervals.values())flush(track);
      intervals.clear();
    }
  };
}

// One switched resistive load per exact thermal node. Keep unrelated base heat intact.
const heaterNodes=new WeakSet();
export function bindHeater(thermal, id, { watts, nodeId='root' } = {}) {
  if (!Number.isFinite(watts) || watts <= 0) throw new RangeError('Invalid heater watts');
  // Use the exact registered node incarnation, not just an ID and a coincidental
  // equal heatPowerW on a replacement asset.
  const entry=thermal.entries.get(id),node=entry?.nodes.get(nodeId);
  const current=()=>Boolean(node&&thermal.entries.get(id)===entry&&entry.nodes.get(nodeId)===node);
  const read = () => current()?thermal.readState(id,nodeId)?.heatPowerW:undefined;
  const base = read();
  if (!Number.isFinite(base)||!Number.isFinite(base+watts)||Math.abs(base+watts)>1e9) throw new Error('Missing or invalid thermal node');
  if(heaterNodes.has(node))throw new Error('Thermal node already has a heater binding');
  heaterNodes.add(node);
  let powered = false, disposed = false;
  function readPowered(){
    if(disposed||!current())throw new Error('Heater binding is stale');
    if(read()!==base+(powered?watts:0))throw new Error('Thermal power changed externally');
    return powered;
  }
  function setPowered(enabled) {
    if (typeof enabled !== 'boolean') throw new Error('Invalid heater command');
    if (readPowered() === enabled) return;
    thermal.setHeatPower(id, base + (enabled ? watts : 0), { nodeId });
    powered = enabled;
  }
  return {
    setPowered,readPowered,
    // Only exact node removal or successful restoration of base heat retires
    // this trusted binding. A live read failure is not retirement.
    isRetired:()=>disposed||!current(),
    dispose() {
      if(disposed)return;
      if(current()){setPowered(false);readPowered();}
      disposed=true;heaterNodes.delete(node);
    }
  };
}
