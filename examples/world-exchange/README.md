# Two independent worlds exchanging authored content

This runnable Node host example composes existing owner-scoped publication,
PPACK v3 prefab capture, local interaction points, resident affordances, real
physics and canonical simulation snapshots. No new engine component, storage
protocol, public MCP operation, model, cloud service or dependency is added.

Run from the source repository:

```sh
npm exec -- vitest run tests/integration/world-exchange.test.js
```

The test creates a new temporary owner repository and two independent actual
Runtime instances, then removes its own data. It exercises trusted local host
APIs (including the same `FileAssetRepository` used by MCP), not a claim of a
new remote cross-world protocol.

## Exchange

- Tide Harbor: a rotary tide-repair gauge, with a separately published physical
  placard and resident. Valley Common: a prismatic crate-sorting gauge, also
  with a placard and its own resident. The source resident physically uses the
  original before capture. Explicit author-side publication pins each actual
  compiled asset version in the owner's immutable library.
- Capture the managed two-member group using the existing PPACK v3 contract.
  Transfer only its pinned asset references, purpose/version data, member
  poses and object-local approach point. No source object state, approval,
  credential, private note, job receipt or executable callback is in the
  prefab. The target supplies its own known recipe content digest and exact
  resident/target/step permission before accepting it.
- The same intrinsic device can be placed and rotated in a different world.
  The target actor navigates to the independently resolved approach point,
  discovers the object through the existing resident affordance adapter, and
  runs an actual solver-verified action. The old source device, state, private
  author data and clock are unchanged by the other world's action.
- The reverse transfer independently moves the valley sorter into the harbor.
  Both copies begin at the asset's rest state, not the opened state of their
  authoring instances. Each runtime can be selected and stepped without
  advancing the other.

## Trusted staging boundary

Ordinary `scene.prefab` preflight deliberately reports admission only:
missing recipes are advisory and generic editing does not prohibit all
intersections. This example's host is stricter and serializes one requested
exchange at a time:

1. Check that the owner, destination catalogue's exact normalized recipe hash,
   actor/target and actual step grants are approved. Resolve all published
   asset versions and verify owner-scoped hashes with the existing repository.
2. Prepare an independent destination Runtime from its own **canonical**
   simulation snapshot and clock. Attach the exact validated assets, call
   existing prefab preflight and instantiate in that isolated Runtime.
3. Check actual new root and moving-part collider penetration against external
   registered bodies, with a 5 mm numerical/contact allowance. Reject an
   unavailable solver; verify pinned asset identity. Refuse a changed target
   revision/tick instead of returning a stale preparation.
4. The trusted serial example host replaces only the selected destination
   handle on success, closes the prior handle and separately saves the new
   canonical snapshot via the existing atomic owner snapshot file. A rejected
   candidate is closed without modifying the previous live target, its asset
   registry, revision, clock or durable checkpoint.

This is a content-level preparation/commit workflow, not an atomic distributed
cross-world operation or a general collision policy for the Scene editor. It
does not prove full future trajectories, load-bearing support of every prop,
or arbitrary concurrent changes. The author owns placement and the caller
owns serialization and commit. Each successful change is reversible in the
destination's ordinary prefab transaction, but closing a prior Runtime does
not merge its runtime/history/task state into a new one.

## Actual headless acceptance on PC2

| Source → destination | Real completed movement | Resolved target-world local point |
|---|---:|---|
| Tide Harbor → Valley Common | 0.9926135 rad | [10.25, 0.09, -8.6] |
| Valley Common → Tide Harbor | 0.4337754 m | [-3.25, 0, 3] |

Both published versions are independently resolved by the destination. The
rotated poses use a 90° yaw rather than hard-coded world approach coordinates.
A deliberately overlapping target produced an actual root-collider penetration
of about -0.430000 m, so the staging host rejected it. Missing/foreign assets,
another owner's access, corrupted immutable asset bytes, missing or altered
same-version recipes, absent broad or step-specific grants, a non-schema state
field, and duplicate destination IDs leave the original target unchanged.
Revoked target permission and an ungranted visitor cannot run the recipe.

The test explicitly steps one world 17 ticks and the other 29 ticks and
checks their clocks do not advance together. A representative run recovered
Harbor at tick 494 and Valley at tick 1065 with their distinct actual joint
coordinates retained. Final tick counts can vary slightly with the verified
navigation/action jobs. The existing canonical-world+clock snapshot is
`exact:false`: no solver-internal warm-start state, renderer state or historical
action receipt is claimed. Each reopened host must receive its own current
permission policy; the demonstrated fresh hosts have no grants and reject
the old job IDs. Neither world is a fork of the other or a background
scheduler.
