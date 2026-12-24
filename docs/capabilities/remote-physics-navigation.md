# Remote physics and navigation

Use the same world ID for every command. Commands use the authenticated owner MCP endpoint and work with an owned headless world or an explicitly paired Studio world. No new actor or project permissions are granted. The owner `full` and `scene` tool profiles both support these operations.

```sh
agentscape physics inspect agent_01 --world WORLD_UUID
agentscape navigation preview agent_01 --to 4,0,2 --world WORLD_UUID
agentscape navigation diagnose agent_01 --to 4,0,2 --world WORLD_UUID
agentscape navigation move agent_01 --to 4,0,2 --expected-revision 12 --world WORLD_UUID
agentscape task status JOB_ID --world WORLD_UUID
```

Use the actual revision returned by a preview or diagnosis instead of the example `12`. The coordinate vector uses world axes and finite values from −100 to 100. Use `--to=-4,0,2` when the first coordinate is negative. Set the bearer using `AGENTSCAPE_MCP_TOKEN`; do not put it in a URL.

| V1 operation | Node client method | MCP tool | Meaning |
| --- | --- | --- | --- |
| `physics.inspect` | `inspectPhysics(world, id)` | `scene_physics_inspect` | Root world pose, body type, collider count and measured solver motion. |
| `navigation.preview` | `previewNavigation(world, { actor, position })` | `scene_navigation_preview` | Real navmesh query from the current actor pose, without moving it. |
| `navigation.diagnose` | `diagnoseNavigation(world, { actor, position })` | `scene_navigation` | Current route plus any provisional recovery affordances. |
| `navigation.move` | `navigate(world, { actor, position }, { expectedRevision, requestId })` | `scene_interact`, action `navigate` | Admit a cancellable locomotion job after checking the managed revision. |

A `source: "transform-state"` physics observation has no solver body: `bodyType` and `motion` are null. Solver observations contain plain values, not backend handles. `tick` identifies the sampled simulation step; a managed revision does not identify a simulation frame. Inactive or unsupported bodies return an explicit error. Reads are allowed when the scene is idle; inspect jobs with `task.status` while they are running.

A preview saying `reachable: true` is not an arrival guarantee. A move computes the route again and uses the existing solver/controller. The move receipt reports only a job ID and initial state. Inspect its terminal `task.status` and require successful verification before treating arrival as confirmed; use `task.cancel` if needed. A stale revision rejects admission, not a change in solver state between fixed steps. After `REVISION_CONFLICT`, re-read and choose whether to issue a fresh request. To recover from a lost reply, retry the same request ID with identical inputs, and check its job status. The client creates an ID if omitted; supply one up front if you need to correlate retries.

The local Engine Scene API reads the same data with `scene.inspectPhysics({ id })`, `scene.previewNavigation({ actor, position })` and `scene.diagnoseNavigation({ actor, position })`. Native Three.js rendering, direct local transforms and solver handles do not go through the transport. This interface does not add remote raw rigid-body setters, force injection, or a new simulation path.
