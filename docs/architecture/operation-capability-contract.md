# World operations and resident capabilities

**Resident managed carry (opt-in).** A Studio owner can grant `asset-carry` to one actor. The existing `pickup`, `navigate`/`navigate_route`, and `place` intents then admit visible, physically eligible managed loads and explicitly named fixed supports. No owner command, private state, or new action is delegated. A picked-up object is anchored, not a force-verified grasp; placement needs settling and live solver contact with the named support. Only a held item with a thermal profile reports its temperature through `touch.heldTemperatureC`; an absent reading means unknown, not zero. Reopening requires a new grant and a new observation.

Status: owner-operation vertical slice and scoped resident capability families, additive to world operation wire v1. No new runtime,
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

## Trusted native semantic devices

The optional `trusted-device` grant is independent of `asset-articulation`;
both may be requested, neither is granted by default, and the navigation-only
Life profile remains unchanged. These are two **reviewed policy families**,
not an editor command and not a permission to invoke normal project callbacks.

The trusted host uses the Engine's native composition functions:
`mountScenePianoKeys(scene,{id,actorId})` for an installed built-in grand piano,
or `mountSceneLampSwitch(scene,{id,actorId})` for an installed built-in desk lamp.
Their actions live in the existing ProjectCapabilities registry. Admission
is stamped by an internal native-host registration function, using private
identity maps and a frozen action; not a field accepted by public
`scene.registerAction`, exposed as a raw runtime registration method, or taken
from the author's asset/world description. The
reviewed policy validates the original built-in asset class, binds the existing
target and actor records and a fresh action incarnation, and supplies the exact
argument schema, bounded availability and expected evidence kind. No arbitrary
serialized policy, code, shell, file access, display content or audio transport
is admitted. Authorized native CodeProject `setup` already receives the raw
`world` as well as the scene facade in this same-origin runtime. It is trusted
host code, not a security sandbox: a malicious authorized JS module with
arbitrary imports can manipulate host state. This boundary prevents remote
role payloads and ordinary project-action metadata from minting authority;
it does not make native creator code untrusted-safe. Use the restricted
execution/data authoring path or actual isolation for untrusted creators.

A visible bound actor can observe only `name`, `available`, and the reviewed
parameters/description. Internal asset and provider binding IDs and private
project state never enter the resident response. The existing `scene_interact`
invoke variant takes `target`, `name`, `args` **without partName**:

- `press_key`: `{midi:60,velocity:0.7}` (strict integer 21–108 and finite
  number 0–1, no coercion, one diagnostic note).
- `set_power`: `{on:true}` (strict boolean; no file, URI or arbitrary payload).

At execution the host checks the original registration and record identities,
actor binding, current visibility, live provider availability and arguments
again before the same cancellable Project action runs. In addition to the
native provider's verified completion, the reviewed semantic evidence kind
must match. The role job contains only status, verification, the allowed
evidence kind and `physicsVerified:false`; it never returns the raw private
provider result. An accepted new attempt clears the previous proof of the
same action; a failed or cancelled operation cannot report the old success.

The key provider observes real mesh travel and release, not applied hand
force, sound or score playback. The lamp provider reads its own actual
PointLight state and isolated shade emissive material, not a redundant
virtual on/off flag. The headless test verifies these properties, not lit
pixels or illumination quality. Disposing an instance releases the
subscription/light/material and authority; replacement or reopening does not
restore a provider/actor binding. A trusted host mounts again, with fresh
device state. Device attachments remain local composition, not arbitrary
callbacks in saved scenes.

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

The real HTTP `resident-device-capabilities.test.js` verifies native key travel,
lamp light state, the two independent grants, forged ordinary callback, stale
visibility/actor/registration, schema failures, cross-role job privacy and
replay. `scene-lamp.test.js` covers disposal, material ownership and save/reopen.
Project-defined `sit` and `stand` are preserved; their existing dedicated policy
is not broadened automatically. To admit another family, require a reviewed
typed input, host-owned policy with an explicit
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
