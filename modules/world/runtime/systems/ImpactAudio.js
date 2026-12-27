import { ROOT_PART } from '../../../asset/model/parts.js';

const identity = p => JSON.stringify([p.kind, p.objectId ?? p.environmentId, p.partName ?? ROOT_PART]);

// Opt-in for a small set of audible bodies. Never drain gameplay collision events.
export function attachImpactAudio({
  simulation, physics, sources, materialOf = () => null, onContact, onImpact, slotFor,
  accepts = () => true, sourceActive = () => true, onError = console.warn
}) {
  let previous = new Map(), lastTick = -1;
  function reset() {
    previous.clear();
    lastTick = -1;
  }
  const unsubscribe = simulation.subscribeStep(() => {
    const tick = simulation.tick;
    if (tick <= lastTick) reset();
    lastTick = tick;
    const current = new Map();
    for (const { id, partName = ROOT_PART } of sources) {
      if(!sourceActive(id))continue;
      for (const hit of physics.articulationContacts(id, partName)) {
        if (!hit.external || !hit.activeContactCount || hit.target.kind === 'unknown' || !accepts(hit)) continue;
        const key = JSON.stringify([identity(hit.source), identity(hit.target)].sort());
        const impulse = hit.impulseAvailable && Number.isFinite(hit.totalImpulse) ? hit.totalImpulse : null;
        if (!current.has(key) || (impulse ?? -1) > (current.get(key).impulse ?? -1)) {
          current.set(key, { hit, impulse });
        }
      }
    }
    const prior = previous;
    previous = current;
    for (const [key, { hit, impulse }] of current) {
      if (onContact) {
        try { onContact({ key, tick, hit, impulse, started: !prior.has(key) }); }
        catch (error) { onError(error); }
      }
      if (prior.has(key) || (!onImpact && !slotFor)) continue;
      const endpoints = [hit.source, hit.target].map(p => Object.freeze({ ...p }));
      const materials = endpoints.map(p => materialOf(p) ?? 'unknown').sort();
      const event = Object.freeze({
        type: 'acoustic.impact', tick, source: endpoints[0], target: endpoints[1],
        materials: Object.freeze(materials), impulse, evidenceKind: hit.evidenceKind
      });
      try { onImpact?.(event); } catch (error) { onError(error); }
      try { slotFor?.(event)?.play(); } catch (error) { onError(error); }
    }
  });
  function forgetObject(id){
    for(const [key,{hit}] of previous)
      if(hit.source.objectId===id||hit.target.objectId===id)previous.delete(key);
  }
  return { reset, forgetObject, dispose() { unsubscribe(); reset(); } };
}
