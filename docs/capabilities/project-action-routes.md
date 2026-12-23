# Project action routes

The Scene API already diagnoses ordinary navigation and joint blockers. This narrowly extends it to **directed traversals that the native project actually registered**. It does not replace Recast, PortalSystem or SceneJobController, and never teleports an actor.

## Declaration

A verified project action can optionally supply a synchronous, read-only route provider:

```js
{
  name: 'cross',
  route: ({actor}) => canPlanCrossing(actor)
    ? {entry: [2,0,-1.8], exit: [2,0,2.8], cost: 2, args: {revision}}
    : null,
  available: ({actor}) => canExecuteNow(actor),
  execute: (args, context) => /* device-owned solver action */,
  verify: (receipt, context) => /* device-owned live evidence */
}
```

The provider must return null when its resource, direction or placement is not usable for the actor. It may advertise a link when invocation is currently out of range: walking to entry is part of planning. The action's normal available check, argument schema and execution preconditions still apply at invocation. The device should include a revision argument wherever geometry or resource availability can change independently. No verification-free action can register a route. Entry and exit are world-space points on opposite ends of a traversal, positive cost is an authored routing preference, not measured seconds. A provider must not mutate simulation, reserve a device, or perform an asynchronous action.

## Planning and execution

Existing `scene_navigation({worldSessionId, actor, position})` / `SceneHandle.diagnoseNavigation` adds an optional `actionRoute` only for worlds declaring these links. Its existing articulation diagnosis is unchanged. The new graph starts from the actual actor solver pose, uses at most 16 declared directed links and 128 real current-world Recast queries, and applies bounded Dijkstra over reachable approach/landing points. Edges are explicit future Scene interactions, never accepted or verified actions. Link cost plus walk path length is a preference score. Budget exhaustion cannot assert an unavailable route; a best route found under exhaustion is marked non-optimal.

Use `actionRoute.recommendation` for **one** next step. Invoke that interaction through the existing `scene_interact`, wait for a terminal `scene_job` and require `status === succeeded && result.verification.status === verified`. Re-observe and call navigation again before each next step. Never execute the entire cached route after the world changes. Current walking and project action availability, stale arguments, physical support, collision sweeps, cancellation and recovery remain the authorities of their respective runtime components. Arrival is checked separately by the application or task verifier.

```text
observe -> diagnose / plan -> invoke one action -> terminal verification -> observe
```

This is not arbitrary TAMP, a general world-state search, a resource scheduler or autonomous LLM task decomposition. The planner reasons only over links offered *now*; it will not hypothesize that a currently undocked ladder or busy lift will become available after unrelated actions. The rehearsal ladder also advertises its physically docked route; its original demo controller and freight archive are unchanged.

## New held-out world: Canal station

Three separate physical quays, two real moving platforms on the first canal, one on the second, an actual sampling-key collider on the last quay. Ordinary navigation returns partial path. When the near platform is blocked, the far platform is selected; the second platform and final approach are re-planned from the actual solver pose. Actor motion on a platform is collision-swept supported displacement, not force-based biped contact. The sampling key verifies its 75 mm displacement, not simulated water chemistry.

See [interactive experiment](../../examples/canal-station/) and [Dot's tool trace](../evidence/canal-dot-2026-12-23.json).
