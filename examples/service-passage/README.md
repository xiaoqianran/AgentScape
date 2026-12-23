# 检修站：单车道通行与连续路线

Open `/examples/service-passage/` in the current build. Two inspectors start in opposite off-lane bays. The physical walls form a 1.14 m wide, 5.6 m long central lane. The two roles receive coordinate goals explicitly; no scene object inventory or other role's private state is needed.

## Authored resource, not automatic narrow-path discovery

Native scene authors may supply `trafficPassages` in `attachNativeScene` (or return it from a Code Project instance): `[{id,min,max,waitingAreas,margin}]`. min/max are world-space axis-aligned 3D bounds; waitingAreas are explicit off-transit bay boxes. Margin defaults to 0.45 m horizontally. Choose it to include the supported actor/cargo clearance and author bays that do not obstruct the exit. Static definitions are recreated with the environment, not persisted as live grants. Ordinary locomotion uses the existing Recast route and Rapier character-controller sweep, not a teleport or wider invisible passage.

- Segment/AABB checks find declared gates along a planned route, including routes with both endpoints outside. Route-ready contenders get all relevant gate resources atomically; disjoint routes are independent. A resource is held for the current leg, with an exact task identity release, and current physical occupancy overrides stale releases/queue order.
- A waiting actor stays in its authored bay (own `motionPhase: waiting-passage`). A non-bay wait is explicitly blocked. A cancelled occupant is not magically removed; it physically blocks the passage until it leaves. A peer returns `PASSAGE_OCCUPIED` if the occupant remains idle, and can retry after evacuation. Route changes recompute claims; the swept step guard stops unclaimed entry.
- Model roles use `scene_interact({requestId,interaction:{action:"navigate_route",positions:[[0,0,0],[-2.5,0,4.9]]}})` after their own observation. Two to eight known coordinates, one owned job; each leg is freshly planned and must arrive, using actual physics. A failed or cancelled leg stops the chain. Total navigation budget is 45 simulated seconds, with the existing wall-clock job bound; each leg counts against the role action budget.
- Only role-local completed/requested leg counts and safe failure categories are returned, not other actors' identities or global routes. The joint history transaction and terminal receipt barrier from the preceding phase remain. Arbitrary pickup/place/project-action chains are not automatically pre-authorized; they require fresh observations and reviewed capability contracts.

## Verification limits

This is explicit, bounded single-lane navigation scheduling, not automatic bottleneck discovery, a substitute for physical character collision checking, or a traffic guarantee for arbitrary unregistered/statically edited geometry, oversized cargo or teleporting devices. The separated waiting areas are part of the authored navigation contract. Multiple gates acquired atomically can reduce throughput conservatively. Test the actual geometry and safe bays for a new scene.

`tests/integration/service-passage.test.js` compares the original unregistered head-on route against the same real fixture with the gate, tests multi-leg transit, idle occupancy evacuation/retry, queued cancellation, a carrying chain in the open depot, and unrelated motion. `tests/world/passage-traffic.test.js` checks FIFO, exact release, atomic multi-volume arbitration, floor separation and invalid geometry. `tests/browser/service-passage.spec.js` drives separately authenticated real role MCP clients through production Chromium.
