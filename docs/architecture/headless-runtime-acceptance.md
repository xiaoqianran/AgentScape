# Headless Runtime installation boundary (development preview)

Repository baseline: `a0efcae3`. The private `sdk/runtime` package does not change any
published version or replace the existing Engine. The old Engine constructor composes
Rapier + Recast; the small package composes transform-only physics + unavailable
navigation around the **same** world kernel. Both use the same asset consumption layer.
Persistent asset imports and compiler/admission APIs stay in Engine.

## Reproduce

- `npm --prefix sdk/runtime run verify` builds, packs and installs a tarball in a temporary
  external consumer. It verifies the actual package lock, strict TypeScript calls,
  spawn/history/step/dispose, missing navigation, then optional Rapier, Jolt and Recast.
- `npx vitest run tests/integration/headless-runtime-profile.test.js` compares Engine and
  slim worlds using the same Rapier scenario; covers cancelled spawn, unchanged revision,
  borrowed assets and disposal while an environment is being created.

## PC2 evidence

- Default clean install: **4 packages including Runtime**, Three.js (host peer),
  three-mesh-bvh and Zod. No installed Rapier, Jolt, Recast, React, CLI, MCP, GS,
  Sharp or compiler. Real Node import and physics-free world startup succeeded.
- Runtime tarball: 230,638 bytes packed; 977,623 bytes unpacked, 15 files. Same source
  baseline full Engine pack: 18,935,218 bytes packed; 47,041,975 bytes unpacked,
  682 files. These are **package** sizes, not total installed dependencies, heap,
  or proof of faster execution.
- Same cup at y=2 after 120 fixed steps: transform y=2 (no solver), Rapier
  y=-0.000045, Jolt y=-0.000014 (both settled on the floor). In the clean consumer,
  requested Recast paths succeeded with both solvers; absent navigation returned
  `NAVIGATION_PROVIDER_REQUIRED`. Numerical results describe this fixture, not
  general solver equivalence. Strict TypeScript checks covered each public entry.
- 62 regression test files, 268 assertions/tests passed across assets, world
  mutation, disposal, navigation and package integration. Not a full-repository run.

## Limits

There is no GLB library binary, renderer, hosted compiler, durable document editor,
remote session, or network transport in this tarball. It still uses the Three.js
scene graph, BVH and schema/geometry helpers; “headless” does not mean zero geometry
or no Three.js. Physics or routing that needs a real solver requires its peer(s).
The checks above ran on Node, not an actual browser Worker, and do not benchmark startup.
