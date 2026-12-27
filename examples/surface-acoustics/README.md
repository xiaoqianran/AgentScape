# Optional weather, thermal moisture and contact hearing

A trusted local Engine host may opt into this composition for visible or
headless managed worlds. It uses the **existing** fixed simulation clock,
timeline weather, lumped thermal state, physical collider raycast and solver
contacts. Nothing is enabled automatically, and no Core, browser, GPU, model or
external audio service is required. The output is gameplay moisture and a
bounded hearing cue, not fluid simulation, measured relative humidity, acoustic
pressure, waveform playback or an actor's authority to alter weather.

```js
import {mountSceneSurfaceAcoustics,surfaceAcousticsStateCodec} from 'agentscape3d-engine';
// Open the managed scene with extensionCodecs:[surfaceAcousticsStateCodec].
// The host explicitly binds actual physical scene objects.
const config={
  surfaces:[
    {id:'sample', material:'metal', exposure:{type:'vertical-probe',localPosition:[0,.1,0]}},
    {id:'indoor_mat', material:'fabric', exposure:{type:'authored',exposed:false}}
  ],
  sources:[{id:'weight',material:'metal'}]
};
const mount=mountSceneSurfaceAcoustics(scene,{
  ...config,onSound:event=>console.log(event.category,event.evidenceKind,event.radius)
});
console.log(mount.read());
const snapshot=mount.snapshot();
await scene.extensionState.set(surfaceAcousticsStateCodec.id,snapshot,{required:true});
const bundle=(await scene.save()).value;
mount.dispose();
// On reopening with the same codec, revalidate and explicitly remount:
// const mount=mountSceneSurfaceAcoustics(reopened,{
//   ...config,snapshot:reopened.extensionState.get(surfaceAcousticsStateCodec.id)
// });
```

- At most 32 surfaces and 16 audible root bodies. Each surface has its own
  wetness in [0,1], optional initial wetness and an explicit exposure rule.
  The authored rule is a fixed content declaration; the probe is **one actual
  vertical ray**, sampled at the supplied object-local position transformed by
  the live physical pose and uniform scale. It checks external colliders up to
  20 m above the probe (excluding the object's own colliders). A hit blocks
  rain uptake at that sample; clear means only this ray was clear. This does
  not detect wind-driven rain, material permeability or complete shelter.
  Unavailable query evidence never becomes a fabricated clear/covered result.
- Rain/storm precipitation increases exposed wetness; drying uses canonical
  humidity, wind and actual root-node temperature if present. A heated sample
  follows the existing thermal system; the same asset instances remain
  independent. The author can compose `mountSceneHeater` and optional power
  bus separately. No heater, clock, weather or physics state is duplicated.
- A source's real physical contact produces a bounded gameplay radius based on
  authored material, impulse or motion and local wetness. The optional
  `rollingRadius` is an authored **local** effective radius, scaled by the
  instance's uniform scale; rolling/slide distinction is an approximation.
  The timeline queues the cue for the next completed fixed tick. Existing
  actor hearing then considers physical ear position, distance and raycast
  occlusion. The event radius is not a real-world decibel measurement, and
  the host callback is diagnostic, not a receipt or model instruction. Callback
  failures (including rejected promises) are isolated without awaiting them.
- The managed host captures exact records, not just names or mesh identity.
  Removed/replaced records retire; a same-ID same-asset replacement must be
  bound anew and cannot inherit moisture or queued contact sound from the
  obsolete incarnation. Dormant records pause; only the affected endpoint's
  pending and active observed cues are cancelled on removal or deactivation.
  Unrelated contact pairs and authored cues are unaffected. Disposal cancels
  this mount's observed cues. One composition per managed world; dispose before
  remounting. World restore/reset/replacement closes the composition.
- A snapshot contains only bounded declarative config, actual asset references
  and local wetness. It may omit retired rows. Restore needs a fresh host mount
  against matching config and active physical entities; the codec validates
  data only, not host permission. No callback, sound cache, source grant or
  begun action is restored. Observed contact cues and currently audible
  contact observations are transient and not serialized; pre-existing
  authored timeline cues retain their ordinary persistence behavior.
  Serialize the host's snapshot and scene save together. A missing required
  codec rejects reopen; an installed codec alone does not start the system.

## Independent authored acceptance

Copy `author.mjs`, `proof.mjs` and `contract-types.mts` into a physical npm
consumer with the packed Engine installed and run `node author.mjs`. The
existing SDK installation gate exercises both the public types and this
example in its existing consumer, without another dependency installation or
browser matrix. The two different layouts use compiled sample plates,
physical canopy/awning, partition and a dynamic brass weight; no internal
imports are needed. The proof compares actual rain, thermal drying, solver
impulses and actor hearing, verifies save/reopen and explicit fresh mount, and
rejects a pending contact cue from a same-ID replacement.

PC2 source acceptance: after ten simulated seconds of rain wetness
0.393469 (covered 0.0), then ten seconds of drying heated/cold samples
0.289807/0.333065 at heated 343.15 K. Real impacts of about 6.0901 in the
solver produced wet/dry gameplay radii 10.4176/12; wet near/blocked
audibility 0.76462/0.26777. These are simulated evidence, not hardware
measurements.