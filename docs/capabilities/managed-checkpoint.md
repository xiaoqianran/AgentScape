# Managed asset and world persistence boundaries

## Choose a save format

- `scene.save()` / `AgentScape.open({bundle})`: portable JSON project, preserving object identity, layout, authored resources and supported runtime state. Ordinary managed body velocities and simulation tick are **not** preserved.
- `scene.saveBudget()`: inexpensive count-only preflight. JSON allows up to 32 distinct non-builtin GLB/compiled assets, 64 MiB total decoded resources, 33.75 MiB per resource (base64 field limit), 96 MiB document. Byte limits remain checked on actual save; `canSaveByCount` is not a promise of success. `RESOURCE_LIMIT` / `DOCUMENT_LIMIT` include code and details; switch to a world archive rather than omit assets.
- `scene.exportWorld(storage, writer, options)` and `prepareWorld(storage, root).commit()`: content-addressed world archives for larger workloads. Inject WorldStorage with a durable backend; commit only after validation. These are still project/state archives, not exact managed solver checkpoints.

Compiled visual resources may differ byte-for-byte from uploaded GLB originals. For raw-file archival retain the original separately. JSON deduplicates repeated references by asset ID, not identical contents across different manifest IDs; CAS shares content hashes where possible.

## Explicit render-only creation

```js
await scene.addModel({id:'display',asset:physicalRecipe}, {renderOnly:true});
```

The legacy `level` field is a **minimum capability requirement**, not a switch disabling a registered body's physics. The optional local SDK `renderOnly:true` derives or reuses a visual-only asset for Recipe, self-contained GLB and existing compiled/GLB references. Querying physics returns transform-state, and save/restore retain that visual asset and no body. Original assets and other instances remain unchanged. This is a derived visual asset ID, not an instance-level override of a physical manifest. Procedural builtins without GLB resources, arbitrary code and mechanical drafts are not supported; a conflicting physical/interactive level is rejected. Remote operations are unchanged.

## Opt-in simple managed physics checkpoint

```js
const checkpoint = (await scene.saveCheckpoint()).value;
const fresh = await AgentScape.open({checkpoint, autoStart:false});
```

A versioned, integrity-checked checkpoint combines a portable project bundle with the fixed-timestep simulation clock and simple managed dynamic bodies' linear/angular velocity and sleeping flag. The fresh scene is closed on restore failure. Portable project semantics and existing save/import APIs remain unchanged. Native overlay / native physics persistence is a separate feature.

Checkpoint v1 deliberately refuses unsupported scope: native or project-defined entities, agents/NPCs, held or dormant objects, articulated/kinematic bodies, thermal/behavior state and active timeline cues/keyframes; active jobs are blocked by scene lifecycle. It is only available within portable project budget, requires the same physics backend, and marks `exact:false`. Contact warm-start state, solver caches, custom constraints and RNG, navigation/planning reservations, pending actions and prior verification evidence are not captured. It is **not** deterministic simulation replay; only simple-body velocity/pose/sleep and the fixed-tick clock are restored, with the renderer/host remaining separate.
