import { attachImpactAudio } from './ImpactAudio.js';
import {notifyObserver} from '../../../../foundation/notifyObserver.js';

// Authored gameplay radii in world units, not calibrated sound pressure.
const radii = new Map(Object.entries({
  metal: 12, glass: 10, stone: 9, wood: 7, plastic: 5, rubber: 3, fabric: 2
}));
const zero = [0, 0, 0];
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const difference = (a = zero, b = zero) => a.map((x, i) => x - b[i]);

// Sphere approximation. Only opt into rolling for a known rolling radius.
function movement(physics, { source, target, normal }, radius) {
  if (!Array.isArray(normal) || !Math.hypot(...normal)) return null;
  const motion = p => p.objectId && physics.getMotion(p.objectId, { partName: p.partName });
  const a = motion(source), b = motion(target);
  const v = difference(a?.linearVelocity, b?.linearVelocity);
  const n = normal.map(x => x / Math.hypot(...normal));
  const speed = Math.sqrt(Math.max(0, dot(v, v) - dot(n, v) ** 2));
  if (!(speed > 0.05)) return null;
  const w = difference(a?.angularVelocity, b?.angularVelocity);
  const rim = radius * Math.sqrt(Math.max(0, dot(w, w) - dot(n, w) ** 2));
  return { kind: Math.abs(rim - speed) < speed * 0.25 ? 'roll' : 'slide', speed };
}

export function attachContactAcoustics(world, {
  sources, materialOf = () => 'unknown', radiusOf = () => 0,
  rollingRadiusOf = () => 0, wetnessOf = () => 0, accepts, sourceActive, observedSourceOf,
  slotFor, onSound, onError = console.warn
}) {
  const { simulation, physics, timeline } = world;
  const liveCues = new Map();
  const interval = Math.max(1, Math.round(0.15 / simulation.fixedDt));
  const notify=invoke=>notifyObserver('Contact acoustic error observer failed',()=>{
    try{const result=invoke();return result?.then?Promise.resolve(result).catch(onError):result;}
    catch(error){return onError(error);}
  });
  function onContact({ tick, hit, impulse, started }) {
    if (!started && tick % interval) return;
    const { source, target } = hit;
    const observedSource=observedSourceOf?.(source);
    if(observedSourceOf&&!observedSource)return;
    const motion = started ? null : movement(physics, hit, rollingRadiusOf(source));
    if (!started && !motion) return;
    const kind = motion?.kind ?? 'impact';
    const materials = [source, target].map(p => String(materialOf(p) ?? 'unknown')).sort();
    const range = materials.map(m => radiusOf(m) || radii.get(m) || 6);
    const wet = Math.min(1, Math.max(0, wetnessOf(source), wetnessOf(target)));
    const strength = motion ? Math.min(1, motion.speed / 2)
      : impulse === null ? 0.5 : Math.min(1, Math.sqrt(Math.max(0, impulse) / 3));
    const radius = Math.min(12, Math.sqrt(range[0] * range[1]) * strength * (1 - wet * 0.4));
    if (!Number.isFinite(radius) || radius <= 0) return;
    const cue = { kind: 'sound', source: source.objectId, category: 'contact.' + kind,
      radius, ticks: interval };
    const event = Object.freeze({ ...cue, tick, materials: Object.freeze(materials),
      impulse, evidenceKind: hit.evidenceKind, wetness: wet, speed: motion?.speed ?? null });
    // The timeline has already advanced this tick. Queue hearing for the next one.
    const cancel=timeline.schedule(tick + 1, cue, observedSource?{observedSource}:undefined);
    // Retain exact observed cue cancellation through its brief audible lifetime.
    // Legacy authored cues only need the old one-tick pending lifetime.
    liveCues.set(cancel,{source:source.objectId,target:target.objectId,until:tick+1+(observedSource?interval:0)});
    notify(()=>onSound?.(event));
    notify(()=>slotFor?.(event)?.play());
  }
  const cleanup = simulation.subscribeStep(() => {
    for(const [cancel,entry] of liveCues)if(entry.until<=simulation.tick)liveCues.delete(cancel);
  });
  const contacts = attachImpactAudio({ simulation, physics, sources, accepts, sourceActive, onContact, onError });
  function reset() {
    for (const cancel of liveCues.keys()) cancel();
    liveCues.clear();
    contacts.reset();
  }
  function forgetObject(id){
    for(const [cancel,entry] of liveCues)if(entry.source===id||entry.target===id){cancel();liveCues.delete(cancel);}
    contacts.forgetObject(id);
  }
  return { reset, forgetObject, dispose() { reset(); cleanup(); contacts.dispose(); } };
}
