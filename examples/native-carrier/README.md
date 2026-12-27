# Optional native straight carrier

This trusted local Engine adapter moves one upright native kinematic box
platform along a bounded straight 3D route. It reuses NativeSceneHost's
existing before-step kinematic sync, the actual physics solver, fixed-step
action lease, actor controller, body shape sweeps and contact queries.
There is no new vehicle solver, NavMesh, actor policy or default dependency.
The old freight-lift example remains its own authored loading/shaft/gate/
unloading procedure; those fixed rules are not general engine rules.

```js
import {AgentScape,mountNativeCarrier,nativeCarrierStateCodec} from 'agentscape3d-engine';
let carrier;
const host=await AgentScape.attach({
  scene,camera,renderer,staticMeshes,hostProjectId:'my-carrier',hostRevision:'1',
  extensionCodecs:[nativeCarrierStateCodec],
  onFixedStep:(dt,tick)=>carrier?.update(dt,tick)
});
// The host first binds the actual native kinematic single-box deck, actual
// dynamic cargo and an existing managed resident on the deck.
const config={platformId:'deck',cargoIds:['parcel'],actorId:'resident',
  from:[0,.4,0],to:[3.2,.4,0],durationSeconds:6};
carrier=mountNativeCarrier(host,config);
const result=await carrier.begin('to'); // host runs the ordinary frame/step loop
console.log(result,carrier.verifyArrival('to'));
carrier.dispose();
host.close();
```

- The explicit host configuration names one actor, one level (yaw allowed)
  platform with a single centred root box collider, and 1–4 dynamic root
  cargo bodies. Body queries must support the real solver/shape sweep;
  geometric-contact-only backends do not qualify as solver contact evidence.
  No multi-part deck, tilting, changing shape or arbitrary steering.
- Route length 0.2–12 m, duration 2–30 s, cosine speed profile capped at
  1.2 m/s and 0.7 m/s² acceleration. The adapter samples the existing fixed
  clock; it never starts another clock. Each target clears the platform,
  actor and cargo sweeps. Cargo moves solely by the solver: actual supporting
  contacts and relative drift are read back every completed motion tick.
  At admission, all travel ticks and verification, cargo requires a downward
  solver-contact normal, a current collider bottom within 8 mm of the actual
  deck top, and a fresh <=8 mm downward cast of that same collider to the
  exact deck. These conservative proximity checks reject stale contact
  manifolds after immediate host pose edits; geometry alone is never proof.
  The deck visual pose must agree with its actual solver collider. Actors
  must have an actual collider foot gap of -2 to +6.5 cm to stand on a
  supporting surface; the wider egress planning ray is not arrival evidence.
  The actor's supported motion uses the existing kinematic character sweep,
  not force-based balance. `cargoPhysicsVerified` identifies that actual
  cargo proof; `physicsVerified:false` describes the combined job honestly.
- Actors/cargo must already be on the deck and cargo settled. Loading,
  equipment, stations, docking geometry and grants belong to the author.
  A host may optionally provide a same-height straight egress point
  (`exits.from`/`exits.to`, at most 4 m horizontally from the dock);
  the actor must reach it on actual environment support, including a small
  level seam. Failure of egress is not successful delivery. Cargo stays on
  the deck; this is not automatic freight unloading or general navigation.
- Exact platform/cargo registrations are exclusively claimed by the mount;
  the existing movement reservation exclusively owns that actor during a
  job. There is **no** automatically registered tool or role grant. The
  example's host explicitly registers one existing project action for its
  own actor, and the verifier re-reads actual arrival. Another actor is
  rejected. Cancellation stops at the actual pose; a fresh trusted host
  `begin(destination,{recover:true})` may recover along the same route if
  all participants are still supported. A replacement body cannot take
  over a stale job or mount.
- `snapshot()` requires an idle, actual, observed dock and settled cargo.
  Only exact declarative route configuration and dock are portable, not
  job progress, a movement lease, a source callback or authorization.
  **The host must call snapshot before saving the native overlay; this
  adapter does not globally replace the existing saveOverlay API.** Native
  kinematic position belongs to the host. On reopen, recreate the trusted
  native source at the saved dock, restore the overlay's actual dynamic
  cargo and managed actor state, and mount afresh against the validated
  snapshot. The adapter does not teleport a live body to a claimed saved
  dock or resume a pending action. Its fresh verifier is initially unverified.

## Actual author acceptance

Copy `author.mjs`, `worlds.mjs` and `contract-types.mts` to an independent
physical consumer with the packed Engine and host-provided Three.js, then
run `node author.mjs`. The existing SDK installation gate copies these
files into its already installed consumer; no extra dependency installation
or browser matrix is required. Source integration exercises the same
authored river ferry and warehouse pallet factory.

PC2 headless Rapier, fixed 1/60 s: both trips carried an actual 3 kg dynamic
crate with 360/360 solver contact ticks and no cargo transform command.
The horizontal ferry travelled 3.2 m in 6 s, cargo relative drift at most
6.45 μm, and the actor physically walked onto the receiving dock at
[1.2, 0.541, 2.077]. The separate sloped warehouse pallet travelled 3.2 m
horizontally and 0.9 m vertically in 6 s; cargo drift at most 9.54 μm.
The pallet stayed level. The actual native overlay reopened each at its
dock with no old owner/job or new verified receipt. Real obstacle and
egress blockage, missing cargo contact, actor lease contention, cancellation,
fresh recovery, same-ID platform and actor replacement, and unauthorized
actor jobs are regression cases. These are simulated physical tests, not
measurements of a real ferry, forklift or passenger force.
