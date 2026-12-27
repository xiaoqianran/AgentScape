# Optional planter ecology and water balance

The existing managed Engine already owns weather, physics, joint state, thermal
temperature and the simulation clock. This optional composition adds **soil
water in litres**, bounded growth/health scalars and a finite supply ledger.
It does not reinterpret the separate dimensionless surface-wetness/acoustics
state as soil water. It is an authored gameplay model, not a hydrology, fluid
or botanical solver. It does not grow meshes/colliders, create harvest items,
change the weather or claim realistic plant lifetimes. Authors may depict
the read-only growth state separately.

```js
import {mountScenePlanters,planterStateCodec} from 'agentscape3d-engine';
// Open the scene with extensionCodecs:[planterStateCodec].
// The named physical objects and actual valve joint must already exist.
const config={
  tank:{id:'tank',capacityL:4,initialWaterL:3},
  beds:[
    {id:'herbs',areaM2:1,capacityL:2,initialWaterL:.25,
      exposure:{type:'vertical-probe',localPosition:[0,.4,0]},
      irrigation:{valveId:'gate',partName:'tap',flowLps:.3}},
    {id:'outdoor',areaM2:1,capacityL:2,
      exposure:{type:'authored',exposed:true}}
  ],
  model:{rainMmPerHour:50,evaporationMmPerHour:1,transpirationMmPerHour:2}
};
const plants=mountScenePlanters(scene,config);
// Host grants fresh irrigation admission; valve still must physically open.
plants.setIrrigationEnabled('herbs',true);
console.log(plants.read().beds);
// Serialize the host operations and pause stepping for a coherent save.
plants.quiesce();
const snapshot=plants.snapshot();
await scene.extensionState.set(planterStateCodec.id,snapshot,{required:true});
const bundle=(await scene.save()).value;
plants.dispose();
// Reopen with the same codec, then explicitly mount:
// mountScenePlanters(reopened,{...config,snapshot:reopened.extensionState.get(planterStateCodec.id)})
// Even a restored open valve has zero irrigation until fresh host admission.
```

## Authored rules, measured inputs

- One opt-in composition per managed scene, up to 32 physical beds. A bed
  specifies its area, finite soil capacity and optional starting moisture,
  growth/health, optimum temperature/tolerance, growth/stress duration in
  simulated seconds and an authored light-transmission factor. Defaults:
  zero soil water/growth, health 1, optimum 22°C/tolerance 20°C, growth time
  3600s/stress time 300s, light transmission 1. Growth follows bounded
  water/light/temperature/health factors. Drought and unsuitable temperature
  can decrease health; it is not a learned species model.
- Rain/storm amount is authored maximum intensity (mm/h) × precipitation ×
  area (m²) × step seconds / 3600; 1 mm per m² equals 1 L.
  The existing vertical-probe shelter query is shared with SurfaceAcoustics:
  one point in the actual object's transformed local frame, external solver
  colliders up to 20 m above it. A fixed authored exposure declaration is
  also supported. A clear ray is only a clear point sample, not a full roof
  or wind-driven rain model; light transmission is separate authored content.
  Humidity, wind, daylight and actual thermal root temperature (or ambient
  temperature if the object has no thermal model) influence evaporation,
  transpiration and growth. Missing required live probe/temperature evidence
  freezes that bed rather than inventing a result.
- A single optional finite tank is shared by the configured beds. Each
  irrigation input binds an exact physical object's actual prismatic/revolute
  joint, its declared open/closed coordinates and a bounded flow L/s.
  Actual rigid-body and joint capability, exact live solver body/joint/parent
  handles and finite body poses are required; a transform-only visual pose
  cannot supply water. The measured solver coordinate determines continuous opening; the small
  closed-position tolerance suppresses phantom jitter leakage. No command,
  authored target or receipt substitutes for a real position. The host must
  explicitly arm each bed. Ordinary actors continue using the existing
  physical actions/SkillRecipe authorization; this module creates no new
  grant or actor action. If the valve is partially open, water may flow
  regardless of whether an attempted motion later completes: it follows
  physical state, not reported success. Invalid, missing, stale or inactive
  valve/tank/sample evidence produces no irrigation and disarms that admission.
  Recovery with the exact same handles requires fresh explicit host approval.
- Every completed fixed tick apportions scarce tank water proportionally to
  actual demand, independently of author input order. Each bed records total
  rain and irrigation inputs, evaporation/transpiration and overflow outputs,
  remaining water and age ticks. Soil/tank cannot exceed capacity or go
  negative. A tank is not automatically refilled; overflow drains from this
  model. No fluid pipes or global inventory are simulated. Compensated ledger
  addition and balance derived from cumulative irrigation avoid growing
  roundoff; save stores totals and not sub-ULP live arithmetic residuals.
  Reopen is equal within physical numerical tolerance, not bitwise replay.
  Ledgers are bounded (1e9 L per cumulative channel); exhaustion/clock faults stop this instance
  with a diagnostic rather than returning partially updated state.
- Removal, same-ID replacement or streaming deactivation cannot revive an old
  irrigation admission. Recreated solver bodies/joints for the same ObjectStore
  record also retire the old physical binding; a fresh trusted mount is needed.
  Unrelated beds continue. A removed bed's last values
  are explicitly marked retired, not observations of its replacement.
  A stale bound configuration cannot be snapshotted as a replacement; the
  trusted author must reconcile/remount. Restore/reset/environment replacement
  closes the old composition. `snapshot()` requires quiescing irrigation;
  its strict v1 codec binds actual asset IDs, exact config and fixed dt,
  finite volumes, physical water balance with tiny bounded numerical tolerance,
  age/rate-reachable ledger and bounded growth/health/age, not callbacks,
  grants or runtime handles. Same physical open valve after reopen still
  does not authorize delivery. Required missing codec fails before opening.

## Independent author acceptance

Copy `author.mjs`, `proof.mjs` and `contract-types.mts` into an independent
physical npm consumer with the packed Engine. Run `node author.mjs`. The
existing SDK installation gate uses its already installed consumer to check
the types and run this proof; it adds no separate installation or browser
matrix.

Two authored layouts were exercised using real solver/thermal state on PC2:
nursery rain 1.200 L over ten simulated seconds (actual covered bed 0 L),
overflow 0.198717 L, heated/cold water 0.632550/0.797823 L and real
simulated temperature 343.15 K; dry control growth 0, health 0.666667.
The nursery runs an explicitly accelerated authored daylight/night/dawn
cycle, stores 1320 age ticks and resumes to 1380; this is **not** a real
24-hour botanical experiment.

The cooperative roof garden uses an actual compiled prismatic valve moved
by verified existing actor jobs (open coordinate 0.472734 m; denied actor
proposal produced no steps/flow). The finite 1.1 L tank partially saves
0.248511 L, reopens with the physical gate open but irrigation disarmed, and
only fresh explicit host admission finishes delivery. Flowers/herbs receive
0.366667/0.733333 L in the configured 1:2 ratio; growth increases, water
balance is verified, and same-ID replacement cannot inherit old state.