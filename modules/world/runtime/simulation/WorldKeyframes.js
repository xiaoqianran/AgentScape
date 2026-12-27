import {z} from 'zod';
import {Quaternion} from 'three';
import {timelineEnvironmentSchema} from './TimelineEnvironment.js';

export const MAX_KEYFRAME_TICK=216000;
const tick=z.number().int().nonnegative().max(MAX_KEYFRAME_TICK);
const id=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
const vec3=z.tuple(Array.from({length:3},()=>z.number().finite().min(-10000).max(10000)));
const quaternion=z.tuple(Array.from({length:4},()=>z.number().finite())).refine(q=>Math.abs(Math.hypot(...q)-1)<.0001);
const pose=z.object({position:vec3,quaternion,scale:z.number().min(.05).max(20)}).strict();
const frames=value=>z.array(z.object({tick,value}).strict()).min(1).max(128).refine(list=>list[0].tick===0&&list.every((frame,index)=>index===0||frame.tick>list[index-1].tick),'Keyframes require unique increasing ticks starting at zero');
const common={id,interpolation:z.enum(['linear','smooth','step']).default('linear')};
export const keyframeTrackSchema=z.discriminatedUnion('kind',[
  z.object({...common,kind:z.literal('environment'),keyframes:frames(timelineEnvironmentSchema.strict())}).strict(),
  z.object({...common,kind:z.literal('visualTransform'),targetId:id,keyframes:frames(pose)}).strict()
]);
const tracks=z.array(keyframeTrackSchema).max(32).refine(list=>{
  const ids=new Set(),targets=new Set();let count=0;
  for(const track of list){
    const target=track.kind==='environment'?'$environment':track.targetId;
    if(ids.has(track.id)||targets.has(target))return false;
    ids.add(track.id);targets.add(target);count+=track.keyframes.length;
  }
  return count<=1024;
},'Duplicate track, duplicate target or keyframe budget exceeded');
export const keyframeStateSchema=z.object({tracks,playhead:tick,playing:z.boolean()}).strict().refine(state=>{
  const duration=durationOf(state.tracks);
  return state.playhead<=duration&&(!state.playing||state.playhead<duration);
},'Invalid keyframe transport state');
const controls=[
  z.object({operation:z.literal('status')}).strict(),
  z.object({operation:z.literal('replace'),tracks}).strict(),
  z.object({operation:z.literal('seek'),tick}).strict(),
  z.object({operation:z.literal('play')}).strict(),
  z.object({operation:z.literal('pause')}).strict(),
  z.object({operation:z.literal('step'),steps:z.number().int().min(1).max(600)}).strict()
];
export const keyframeCommandSchema=z.discriminatedUnion('operation',controls);
export function durationOf(tracks){return tracks.reduce((end,track)=>Math.max(end,track.keyframes.at(-1).tick),0);}
const lerp=(a,b,t)=>a+(b-a)*t;
function blendEnvironment(a,b,t){
  // Discrete weather/optional-field ownership changes at a keyframe boundary.
  const state={...a,daylight:lerp(a.daylight,b.daylight,t)};
  for(const key of ['precipitation','humidity','temperatureC','sunElevation']){
    if(a[key]!=null&&b[key]!=null)state[key]=lerp(a[key],b[key],t);
  }
  if(a.sunAzimuth!=null&&b.sunAzimuth!=null){
    const delta=((b.sunAzimuth-a.sunAzimuth+540)%360)-180;
    state.sunAzimuth=(a.sunAzimuth+delta*t+360)%360;
  }
  if(a.wind&&b.wind)state.wind=a.wind.map((v,i)=>lerp(v,b.wind[i],t));
  return state;
}
export function sampleKeyframe(track,tick){
  const frames=track.keyframes;
  if(tick<=frames[0].tick)return structuredClone(frames[0].value);
  if(tick>=frames.at(-1).tick)return structuredClone(frames.at(-1).value);
  let low=0,high=frames.length-1;
  while(high-low>1){const middle=(low+high)>>1;if(frames[middle].tick<=tick)low=middle;else high=middle;}
  const a=frames[low],b=frames[high];
  if(tick===a.tick||track.interpolation==='step')return structuredClone(a.value);
  let t=(tick-a.tick)/(b.tick-a.tick);
  if(track.interpolation==='smooth')t=t*t*(3-2*t);
  if(track.kind==='environment')return blendEnvironment(a.value,b.value,t);
  return {
    position:a.value.position.map((v,i)=>lerp(v,b.value.position[i],t)),
    quaternion:new Quaternion(...a.value.quaternion).normalize().slerp(new Quaternion(...b.value.quaternion).normalize(),t).toArray(),
    scale:lerp(a.value.scale,b.value.scale,t)
  };
}
const error=(code)=>Object.assign(new Error(code),{code});
export function isKeyframeVisualManifest(manifest){
  return manifest?.capabilityLevel==='visual'&&!manifest.simulation&&manifest.type!=='agent';
}
export function validateKeyframeSnapshotTargets(state,lookup){
  for(const track of state?.tracks||[]){
    if(track.kind!=='visualTransform')continue;
    const target=lookup(track.targetId);
    if(!target||target.active===false||!isKeyframeVisualManifest(target.manifest))throw error('KEYFRAME_TARGET_NOT_VISUAL');
  }
}

/** Simulation-owned fixed-tick transport. No second animation/render loop. */
export class WorldKeyframes {
  constructor(timeline){this.timeline=timeline;this.world=timeline.world;this.reset();}
  reset(){this.tracks=[];this.playhead=0;this.playing=false;this.duration=0;this.lastError=null;}
  hasEnvironment(){return this.tracks.some(track=>track.kind==='environment');}
  snapshot(){return {tracks:structuredClone(this.tracks),playhead:this.playhead,playing:this.playing};}
  status(){return {...this.snapshot(),duration:this.duration,tickRate:Math.round(1/this.world.simulation.fixedDt),environment:this.timeline.environmentState(),environmentRendered:typeof this.world.environment?.applyTimelineEnvironment==='function'||Boolean(this.world.presentation?.cloudWeather&&this.world.rendering?.authoredCloudDisplay?.()==='active'),lastError:this.lastError};}
  validateTarget(track){
    if(track.kind==='environment')return;
    const world=this.world,record=world.store.has(track.targetId)?world.store.get(track.targetId):null;
    if(!record||record.active===false||!isKeyframeVisualManifest(record.manifest)||record.object.animations?.length||world.physics?.getPosition?.(track.targetId)||record.state?.heldBy)throw error('KEYFRAME_TARGET_NOT_VISUAL');
  }
  validateState(state){
    const parsed=keyframeStateSchema.parse(state);
    if(parsed.tracks.some(t=>t.kind==='environment')&&this.timeline.cues.some(c=>c.cue.kind==='environment'))throw error('KEYFRAME_ENVIRONMENT_CUE_CONFLICT');
    for(const track of parsed.tracks)this.validateTarget(track);
    return parsed;
  }
  restore(state){
    if(!state){this.reset();return;}
    const parsed=this.validateState(state);
    this.tracks=parsed.tracks;this.playhead=parsed.playhead;this.playing=parsed.playing;this.duration=durationOf(this.tracks);this.lastError=null;
    // World snapshot already owns current transforms and environment state.
  }
  removeTarget(id){
    const next=this.tracks.filter(track=>track.kind!=='visualTransform'||track.targetId!==id);
    if(next.length===this.tracks.length)return;
    this.tracks=next;this.duration=durationOf(next);this.playhead=Math.min(this.playhead,this.duration);
    if(this.playhead>=this.duration)this.playing=false;
    this.notify('target-removed');
  }
  notify(reason){this.world.events?.emit('timeline.keyframes.changed',{reason,playhead:this.playhead,playing:this.playing,duration:this.duration},{isolateListeners:true});}
  apply(tick,worldTick=this.world.simulation.tick,rollbackFrame=false){
    // Validate all targets before writing any channel.
    for(const track of this.tracks)this.validateTarget(track);
    const priorEnvironment=rollbackFrame?this.timeline.environmentState():null;
    const priorPoses=[];
    try{for(const track of this.tracks){
      const value=sampleKeyframe(track,tick);
      if(track.kind==='environment'){
        if(JSON.stringify(value)!==JSON.stringify(this.timeline.environment)){
          this.timeline.environment=value;this.timeline.publishEnvironment(worldTick);
        }
      }else{
        const object=this.world.store.get(track.targetId).object;
        const previous={position:object.position.toArray(),quaternion:object.quaternion.toArray(),scale:object.scale.x};
        if(previous.position.some((v,i)=>Math.abs(v-value.position[i])>1e-9)||previous.quaternion.some((v,i)=>Math.abs(v-value.quaternion[i])>1e-9)||Math.abs(previous.scale-value.scale)>1e-9){
          if(rollbackFrame)priorPoses.push({id:track.targetId,pose:previous});
          this.world.applyObjectTransform(track.targetId,value,{source:'timeline:keyframe'});
        }
      }
    }}catch(cause){
      // Transport controls use WorldRuntime.mutate. Automatic sampling instead
      // restores only the bounded channels it touched, not the whole physics world.
      if(rollbackFrame){
        try{
          for(const {id,pose} of priorPoses.reverse())this.world.applyObjectTransform(id,pose,{source:'timeline:rollback'});
          if(JSON.stringify(priorEnvironment)!==JSON.stringify(this.timeline.environment)){
            this.timeline.environment=priorEnvironment;this.timeline.publishEnvironment(worldTick);
          }
        }catch(rollbackError){
          this.world.quarantine?.('KEYFRAME_PLAYBACK_ROLLBACK_FAILED');
          throw Object.assign(new AggregateError([cause,rollbackError],'KEYFRAME_PLAYBACK_ROLLBACK_FAILED'),{code:'KEYFRAME_PLAYBACK_ROLLBACK_FAILED'});
        }
      }
      throw cause;
    }
  }
  command(input){
    const args=keyframeCommandSchema.parse(input);
    if(args.operation==='status')return this.status();
    if(args.operation==='step')throw error('KEYFRAME_STEP_REQUIRES_SCENE');
    if(args.operation==='replace'){
      const next=this.validateState({tracks:args.tracks,playhead:0,playing:false});
      this.tracks=next.tracks;this.playhead=0;this.playing=false;this.duration=durationOf(this.tracks);
      this.apply(0);
    }else if(args.operation==='seek'){
      if(args.tick>this.duration)throw error('KEYFRAME_SEEK_OUT_OF_RANGE');
      this.apply(args.tick);this.playhead=args.tick;this.playing=false;
    }else if(args.operation==='play'){
      if(this.playhead>=this.duration)throw error('KEYFRAME_NO_REMAINING_DURATION');
      this.apply(this.playhead);this.playing=true;
    }else this.playing=false;
    this.lastError=null;
    this.notify(args.operation);
    return this.status();
  }
  advance(worldTick){
    if(!this.playing||this.world.mutationOwner||this.world.restoring||this.world.faultCode)return;
    try{
      const next=Math.min(this.playhead+1,this.duration);
      this.apply(next,worldTick,true);this.playhead=next;
      if(next===this.duration){this.playing=false;this.notify('ended');}
    }catch(cause){
      this.playing=false;this.lastError=cause.code||'KEYFRAME_PLAYBACK_FAILED';this.world.events?.emit('timeline.keyframes.error',{code:this.lastError,playhead:this.playhead},{isolateListeners:true});
      this.notify('error');
    }
  }
}
