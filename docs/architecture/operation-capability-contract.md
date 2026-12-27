# World operations and resident capabilities

Status: first vertical slice, additive to world operation wire v1. No new runtime,
message bus, physics engine, tool registry, or resident programming authority.

## Boundary

The application owns the operation and the running world owns its facts. A local
SDK may call the native scene directly; the HTTP host binds session ownership,
serialization, cancellation and receipt replay. CLI and Python call the same
owner wire as JavaScript remote clients. MCP is an adapter, not the engine ABI.
Authoring/edit commands, resident interactions, and operator lifecycle commands
must have separate authority projections even when they share implementation.

`SceneTransformPatch.js` is the first migrated owner command: its schema and
bound application handler are used by the old `scene_patch_transform` MCP
alias and the v1 `object.patchTransform` operation. Both use the existing
authenticated session gate and identical replay fingerprint. The command
preserves unspecified current solver fields; requires the current edit revision
and request ID; does not claim physical verification. No network call is added
to the local SDK's hot path. Other v1 operations keep their existing routing and
schemas. Do not migrate them by copying behavior or creating another tool map.

The v1 catalog remains unchanged, including the existing full description.
Future discovery optimization should offer a small role/profile scoped index
and lazy descriptor fetch (no change to v1 without explicit compatibility).
A descriptor may be cached by supported operation version and authority scope;
current object availability may not. In-process ticks and high-volume visuals
remain outside MCP. Larger files use authorized artifact references, and
revision notifications invalidate cached state rather than replay physics frames.

## A bounded resident capability family

`studio_actor_grant` optionally accepts `capabilities: ["asset-articulation"]`.
It deliberately opts this one actor, in this one live paired Studio runtime,
into visible runtime-admitted articulated assets, not into project editing,
arbitrary project action callbacks, arbitrary numeric motor commands or all
owner operations. The default grant and the navigation-only Life profile are
unchanged. A grant is ephemeral and revoked on expiration, runtime change,
explicit revocation or disconnect under existing role limits.

This first family reuses the actual registered asset manifest and interaction
contract, its asset admission, the observation visibility query and the same
physical executor and verifier used by an owner action. It is not a second
capability registry. No special-case device or action verb is required.
A part must have a declared finite target within a valid movable joint, and the
manifest must have ready admission. The world rechecks the actual articulated
record and actor visibility at dispatch and immediately before execution.
Ready describes admissibility, not a guarantee of success; reach, hands,
navigation, collisions and joint completion are resolved by the existing engine.

1. The owner may add an ordinary mechanical asset, or another asset admitted
   by the existing asset pipeline.
2. A role with this scope observes using `scene_perception`. Only visible
   authorized articulation hints include the name and exact part identifier.
   The server keeps the observed asset identity internally; no callbacks,
   hidden object state, or raw parameter metadata are sent to residents.
3. Call the existing `scene_interact` tool, with new bounded variant:
   `{ "requestId": "<UUID>", "interaction": { "action": "invoke", "target": "<observed id>", "name": "<observed name>", "partName": "<observed part>", "args": {} } }`.
   The server binds the actual actor and grant. No role payload supplies
   an actor override, mutable coordinates, owner credential or grant.
4. A running receipt is not success. Poll the existing `scene_job`. The
   terminal role receipt exposes verification and a boolean physicsVerified
   for this operation family, not global raw evidence. An accepted attempt
   supersedes the previous proof of the same physical action on that part;
   an obstruction or failed retry cannot reuse the old success.

A late rejection consumes the existing role attempt budget. Previously
accepted actions may finish after grant revocation (as documented by the
existing role API); revocation prevents new commands, not time reversal.
A matching idempotency key replays the same accepted receipt, changed command
data conflicts. Observations must be refreshed for subsequent commands.
Asset identity and the live record are checked; a prior observation is not a
reservation or immutable snapshot.

## Validation and next extension rule

The real HTTP test `tests/mcp/resident-articulation.test.js` authors two distinct
mechanical assets (sliding greenhouse shade and rotary irrigation valve), uses
the actual paired Studio bridge and one role token, checks the actual joint
motor solver and contact obstruction, tests default-deny, stale visibility,
forged actor/part, replay conflict, failed retry and role-local receipts.
No visual quality claim, no simulated hydraulic flow/cloth, and no imported
model-generated physical assets are implied by this test; it runs genuine
fixed-step physics without rendering.

The application transform patch is an independent owner operation example, not
authority to mutate the world from a role. Cross-client regression is covered
by `remote-lifecycle.test.js`, `remote-cli.test.js`, the world operation
protocol tests and the Python SDK's live MCP replay test.

Project-defined `sit` and `stand` are preserved; their existing dedicated policy
is not broadened automatically. To add a new family (for instance code-driven
piano use), require a reviewed typed input, host-owned policy with an explicit
grant, bounded structural discovery, a live admission check and a trustworthy
semantic verifier. An arbitrary project callback declaring its own success is
never sufficient for physical verification. Keep semantic evidence separate
from physics, and authoring execution (JS/TS native projects or optional
isolation) separate from resident interaction. Python is a remote client or
offline data producer, not a second in-browser tick runtime.

For future operation migrations, retain wire v1, role/profile restrictions,
same error/receipt semantics, unchanged request deduplication, and fresh
evidence after reopen. Do not introduce a universal callable editor tool or
require each new object to change resident decision code. Introduce genuinely
new policy families only when their constraints, resource ownership and
verification can be demonstrated in independent examples.
