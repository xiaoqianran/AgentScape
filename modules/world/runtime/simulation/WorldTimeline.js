import { z } from 'zod';
import { Vector3, Quaternion } from 'three';

const positiveTicks=z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const environment=z.object({weather:z.enum(['clear','rain','snow']),daylight:z.number().min(0).max(1)});
const sound=z.object({kind:z.literal('sound'),source:z.string().min(1).max(256),category:z.string().min(1).max(256),
  radius:z.number().positive(),ticks:positiveTicks});
const cueSchema=z.discriminatedUnion('kind',[sound,environment.extend({kind:z.literal('environment')})]);
export const timelineSnapshotSchema=z.object({
  version:z.literal(1),environment,cues:z.array(z.object({after:positiveTicks,cue:cueSchema})).max(4096),
  sounds:z.array(z.object({remaining:positiveTicks,cue:sound})).max(256)
});

/** Simulation cues and sensory observations scoped to one simulation session. */
export class WorldTimeline {
  constructor(world) {
    this.world = world;
    this.reset();
  }

  reset() {
    this.cues = [];
    this.sounds = [];
    this.environment = {weather:'clear', daylight:1};
  }

  schedule(tick, cue) {
    if (!Number.isSafeInteger(tick) || tick <= this.world.simulation.tick) throw new RangeError('Expected a future simulation tick');
    if (this.cues.length >= 4096) throw new RangeError('Timeline cue limit exceeded');
    const entry = {tick,cue:cueSchema.parse(cue)};
    this.cues.push(entry);
    this.cues.sort((a,b)=>a.tick-b.tick);
    return () => {
      const index = this.cues.indexOf(entry);
      if (index >= 0) this.cues.splice(index,1);
    };
  }

  snapshot() {
    const now=this.world.simulation.tick;
    return {version:1,environment:{...this.environment},
      cues:this.cues.map(({tick,cue})=>({after:tick-now,cue:{...cue}})),
      sounds:this.sounds.filter(s=>s.until>now && this.object(s.source)===s.object)
        .map(({object,until,...cue})=>({remaining:until-now,cue}))};
  }

  rebase(delta) {
    for (const entry of this.cues) entry.tick+=delta;
    for (const sound of this.sounds) sound.until+=delta;
  }

  restore(saved) {
    const state=saved && timelineSnapshotSchema.parse(saved);
    this.reset();
    if (!state) return;
    const now=this.world.simulation.tick;
    this.environment=state.environment;
    for (const {after,cue} of state.cues) this.schedule(now+after,cue);
    for (const {remaining,cue} of state.sounds) {
      const object=this.object(cue.source);
      if (object) this.sounds.push({...cue,object,until:now+remaining});
    }
  }

  object(id) {
    if (this.world.store.has(id)) {
      const record = this.world.store.get(id);
      if (record.active === false) return null;
    }
    return this.world.entities.get(id)?.object;
  }

  advance(tick) {
    if (this.sounds.length) this.sounds = this.sounds.filter(sound=>sound.until>tick);
    if (!this.cues.length || this.cues[0].tick>tick) return;
    const due=[];
    while (this.cues.length && this.cues[0].tick<=tick) due.push(this.cues.shift());
    for (const {cue} of due) {
      if (cue.kind==='environment') {
        this.environment={weather:cue.weather,daylight:cue.daylight};
      } else {
        const object=this.object(cue.source);
        if (!object) continue;
        if (this.sounds.length===256) this.sounds.shift();
        this.sounds.push({...cue,object,until:tick+cue.ticks});
      }
      this.world.events.emit('timeline.'+cue.kind,{...cue,tick},{isolateListeners:true});
    }
  }

  observeSounds(observerId) {
    const observer=this.object(observerId);
    if (!observer) throw new Error('Missing sound observer');
    const origin=observer.getWorldPosition(new Vector3());
    const inverse=observer.getWorldQuaternion(new Quaternion()).invert();
    const result=[];
    for (const sound of this.sounds) {
      if (this.object(sound.source)!==sound.object) continue;
      const delta=sound.object.getWorldPosition(new Vector3()).sub(origin);
      const distance=delta.length();
      if (distance>=sound.radius) continue;
      const target=sound.object.getWorldPosition(new Vector3());
      const hit=this.world.physics?.raycast?.(origin.toArray(),target.toArray(),{excludeIds:[observerId,sound.source]});
      const occluded=Boolean(hit && hit.distance < distance-1e-5);
      result.push({occluded,source:sound.source,category:sound.category,distance,
        direction:delta.normalize().applyQuaternion(inverse).toArray(),audibility:(1-distance/sound.radius)*(occluded ? 0.35 : 1)});
    }
    return result;
  }
}
