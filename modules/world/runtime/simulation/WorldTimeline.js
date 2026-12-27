import { z } from 'zod';
import { rotateVector } from '../ObjectTransform.js';

const positiveTicks=z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
import { timelineEnvironmentSchema } from './TimelineEnvironment.js';
import { WorldKeyframes,keyframeStateSchema } from './WorldKeyframes.js';
export {timelineEnvironmentSchema};
const environment=timelineEnvironmentSchema;
const ACTOR_HEARING_RADIUS=12,ACTOR_HEARING_MIN=.08,ACTOR_HEARING_LIMIT=16;
const sound=z.object({kind:z.literal('sound'),source:z.string().min(1).max(256),category:z.string().min(1).max(256),
  radius:z.number().positive(),ticks:positiveTicks});
const cueSchema=z.discriminatedUnion('kind',[sound,environment.extend({kind:z.literal('environment')})]);
export const timelineSnapshotSchema=z.object({
  version:z.literal(1),environment,cues:z.array(z.object({after:positiveTicks,cue:cueSchema})).max(4096),
  sounds:z.array(z.object({remaining:positiveTicks,cue:sound})).max(256),
  keyframes:keyframeStateSchema.optional()
}).refine(state=>!state.keyframes?.tracks.some(track=>track.kind==='environment')||!state.cues.some(entry=>entry.cue.kind==='environment'),'Environment cue and keyframe conflict');

/** Simulation cues and sensory observations scoped to one simulation session. */
export class WorldTimeline {
  constructor(world) {
    this.world = world;
    this.keyframes=new WorldKeyframes(this);
    this.reset(false);
  }

  bindSession() {
    const world=this.world;
    world.events.on('timeline.environment-state',({state,tick})=>{
      world.environment?.applyTimelineEnvironment?.(state,tick);
      world.presentation.cloudWeather?.apply(state,tick);
    });
    world.events.on('simulation.restored',({tick,previousTick})=>this.rebase(tick-previousTick));
    world.events.on('simulation.reset',()=>this.reset());
  }

  reset(notify=true) {
    this.keyframes.reset();
    this.cues = [];
    this.sounds = [];
    this.environment = {weather:'clear', daylight:1};
    if(notify)this.publishEnvironment();
  }

  environmentState() { return structuredClone(this.environment); }

  // One canonical state; rendering consumes a copy and can never write it.
  publishEnvironment(tick=this.world.simulation?.tick??0) {
    this.world.events?.emit('timeline.environment-state',{state:this.environmentState(),tick},{isolateListeners:true});
  }

  schedule(tick, cue, {observedSource}={}) {
    if (!Number.isSafeInteger(tick) || tick <= this.world.simulation.tick) throw new RangeError('Expected a future simulation tick');
    if (this.cues.length >= 4096) throw new RangeError('Timeline cue limit exceeded');
    const entry = {tick,cue:cueSchema.parse(cue)};
    // Live contact evidence belongs to one exact current incarnation. It is
    // transient, not an authored future cue and never replayed by an archive.
    if(observedSource!==undefined){
      if(entry.cue.kind!=='sound'||!observedSource||this.object(entry.cue.source)!==observedSource)throw new Error('STALE_SOUND_SOURCE');
      entry.observedSource=observedSource;
    }
    if(entry.cue.kind==='environment'&&this.keyframes.hasEnvironment())throw Object.assign(new Error('KEYFRAME_ENVIRONMENT_CUE_CONFLICT'),{code:'KEYFRAME_ENVIRONMENT_CUE_CONFLICT'});
    this.cues.push(entry);
    this.cues.sort((a,b)=>a.tick-b.tick);
    return () => {
      const index = this.cues.indexOf(entry);
      if (index >= 0) this.cues.splice(index,1);
      if(entry.observedSource){
        // Also cancel when due entries have already moved into the current
        // advance batch, or the exact observed sound is already audible.
        entry.cancelled=true;
        const soundIndex=this.sounds.indexOf(entry.observedSound);
        if(soundIndex>=0)this.sounds.splice(soundIndex,1);
      }
    };
  }

  snapshot() {
    const now=this.world.simulation.tick;
    return {version:1,environment:this.environmentState(),
      cues:this.cues.filter(entry=>!entry.observedSource).map(({tick,cue})=>({after:tick-now,cue:structuredClone(cue)})),
      sounds:this.sounds.filter(s=>!s.observed&&s.until>now && this.object(s.source)===s.object)
        .map(({object,until,...cue})=>({remaining:until-now,cue})),
      ...(this.keyframes.tracks.length?{keyframes:this.keyframes.snapshot()}:{})};
  }

  rebase(delta) {
    for (const entry of this.cues) entry.tick+=delta;
    for (const sound of this.sounds) sound.until+=delta;
    this.publishEnvironment();
  }

  restore(saved) {
    const state=saved && timelineSnapshotSchema.parse(saved);
    this.reset(false);
    if (!state) {this.publishEnvironment();return;}
    const now=this.world.simulation.tick;
    this.environment=state.environment;
    for (const {after,cue} of state.cues) this.schedule(now+after,cue);
    for (const {remaining,cue} of state.sounds) {
      const object=this.object(cue.source);
      if (object) this.sounds.push({...cue,object,until:now+remaining});
    }
    this.keyframes.restore(state.keyframes);
    this.publishEnvironment(now);
  }

  object(id) {
    if (this.world.store.has(id)) {
      const record = this.world.store.get(id);
      if (record.active === false) return null;
      if (record.transform) return record;
    }
    return this.world.entities.get(id)?.object;
  }

  position(id, source) {
    if (source.transform) return this.world.physics?.getPosition?.(id) ?? source.transform.position;
    return source.getWorldPosition(source.position.clone()).toArray();
  }

  rotation(id, source) {
    if (source.transform) return this.world.physics?.getRotation?.(id) ?? source.transform.quaternion;
    return source.getWorldQuaternion(source.quaternion.clone()).toArray();
  }

  advance(tick) {
    this.keyframes.advance(tick);
    if (this.sounds.length) this.sounds = this.sounds.filter(sound=>sound.until>tick);
    if (!this.cues.length || this.cues[0].tick>tick) return;
    const due=[];
    while (this.cues.length && this.cues[0].tick<=tick) due.push(this.cues.shift());
    for (const entry of due) {
      if(entry.cancelled)continue;
      const {cue,observedSource}=entry;
      if (cue.kind==='environment') {
        const {kind:_,...state}=cue;
        this.environment=structuredClone(state);
        this.publishEnvironment(tick);
      } else {
        const object=this.object(cue.source);
        if (!object||(observedSource&&object!==observedSource)) continue;
        if (this.sounds.length===256) this.sounds.shift();
        const sound={...cue,object,until:tick+cue.ticks,...(observedSource?{observed:true}:{})};
        if(observedSource)entry.observedSound=sound;
        this.sounds.push(sound);
      }
      this.world.events.emit('timeline.'+cue.kind,{...structuredClone(cue),tick},{isolateListeners:true});
    }
  }

  // Legacy diagnostics retain their shape and permissive query behavior.
  // Actor sensory reports instead require an actual scene-query backend,
  // use the physics-derived ear pose and do not return inaudible entries.
  observeActorSounds(observerId,pose){
    const physics=this.world.physics;
    if(typeof physics?.raycast!=='function'||physics.world===null||
      (typeof physics.backend?.hasCapability==='function'&&!physics.backend.hasCapability('scene-query')))
      return [];
    const {eye,forward}=pose;
    const tick=this.world.simulation.tick;
    return this.traceSounds(observerId,eye,([x,y,z])=>{
      return [x*(-forward.z)+z*forward.x,y,-x*forward.x-z*forward.z];
    },true,tick).sort((a,b)=>b.audibility-a.audibility||a.source.localeCompare(b.source)||a.emittedTick-b.emittedTick)
      .slice(0,ACTOR_HEARING_LIMIT);
  }

  observeSounds(observerId) {
    const observer=this.object(observerId);
    if (!observer) throw new Error('Missing sound observer');
    const origin=this.position(observerId,observer);
    const [x,y,z,w]=this.rotation(observerId,observer);
    return this.traceSounds(observerId,origin,delta=>rotateVector(delta,[-x,-y,-z,w]));
  }

  traceSounds(observerId,origin,direction,actorView=false,tick=this.world.simulation.tick){
    const result=[];
    for (const sound of this.sounds) {
      if (this.object(sound.source)!==sound.object) continue;
      if(actorView&&(sound.until<=tick||['inactive','removing','removed'].includes(this.world.entities.get(sound.source)?.phase)))continue;
      const target=this.position(sound.source,sound.object);
      const delta=target.map((value,i)=>value-origin[i]);
      const distance=Math.hypot(...delta);
      if (distance>=sound.radius||(actorView&&(distance>ACTOR_HEARING_RADIUS||distance<1e-5||!Number.isFinite(distance)))) continue;
      const hit=this.world.physics?.raycast?.(origin,target,{excludeIds:[observerId,sound.source]});
      const occluded=Boolean(hit && hit.distance < distance-1e-5);
      const audibility=(1-distance/sound.radius)*(occluded ? 0.35 : 1);
      if(actorView&&audibility<ACTOR_HEARING_MIN)continue;
      result.push({occluded,source:sound.source,category:sound.category,distance,
        direction:direction(distance?delta.map(v=>v/distance):[0,0,0]),audibility,...(actorView?{emittedTick:sound.until-sound.ticks,heardAtTick:tick}: {})});
    }
    return result;
  }
}
