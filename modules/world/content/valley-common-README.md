# Valley Common · reusable original environment

An original low-poly **starting template**, not a finished autonomous town.
Two banks are connected only by a solid 4.8 m bridge. A community hall,
workshop, home and basin form recognizable landmarks; landscape, trees,
water and building finishes are authored procedurally. No external asset,
soundtrack, cloud provider, or other renderer is required.

## Integration

Factory: `modules/world/content/valleyCommon.js#createValleyCommon`.

- Native environment id: `valley-common`.
- Spawn: `[0,0,10]`; first camera `[25,20,34]` aiming at `[0,1,0]`.
- North across bridge: community hall `[-9,0,-8]` and workshop `[9,0,-8]`.
- South: home `[-9,0,8]`; basin `[8,0,8]`.
- Exposes a standard `root/floor/colliders/navigationRoot/layout/camera/views/dispose`.
  The host owns scene registration and the factory disposes its own resources.
- Available in the built-in Studio catalog and managed SceneProject as
  `environment:{type:"builtin",id:"valley-common"}`. The default world is unchanged.
- Actors, furniture and additional props are separate existing SDK assets,
  not duplicated world/runtime state.

The river and plants are visual. There is no fluid simulation, swimming,
time-of-day simulation, animated vegetation or cloud renderer built into this
factory. The hall/workshop/home are open-front scenery with solid walls and
static furniture; they do not claim a verified chair, job, economy, occupation,
or resident behavior. A later composition can add those existing capabilities.
Bridge handrails, tree trunks and buildings provide physical colliders and
navigation proxies; the banks and bridge are the only walkable land.

## Evidence

`node node_modules/vitest/vitest.mjs run tests/world/valley-common.test.js`
checks deterministic generated colliders, headless lifecycle, four production
Recast routes, a disconnected bridge negative case, and real NativeSceneHost
with the production physics backend. The actor actually traverses the bridge
and reports a verified terminal position; deleting the bridge and its collider
rejects the same physical route. It does not measure long-running simulation,
rendering performance or cross-device save/reopen. A real Chromium screenshot
was manually inspected in an isolated preview; it is visual evidence only and
The integration test `tests/integration/valley-asset-composition.test.js` additionally opens the registered valley through the managed Scene API, applies the shared cloud preset, navigates across the bridge to a mounted piano, verifies a single silent key action and saves/reopens the scene.
