# Studio actor-scoped MCP

The existing owner MCP (/mcp) and restricted developer MCP (/agent-mcp) remain distinct from the **actor endpoint** (/actor-mcp). Actor access is opt-in and server-authorized, not a prompt or a caller-provided project header.

## Grant and connect

1. Connect a live Studio world and claim/select its explicit worldSessionId as the authenticated owner.
2. Call owner-only `studio_actor_grant` with `{worldSessionId,actorId,ttlSeconds:600}`. One active grant per actor per live runtime, 30–900 seconds. The returned bearer token is secret; give it only to that role's client. It does not authorize any owner, developer, file or bridge operation.
3. Independently initialize each role's MCP client at `http://127.0.0.1:39015/actor-mcp` with its own bearer header. There are only four tools:
   - `scene_perception({})`: own current visibility, sound cues, proprioception and grant-local unconfirmed last-seen memory. The token fixes actor/world; no global view option.
   - `scene_interact({requestId,interaction:{action:"navigate",position:[x,y,z]}})`: own movement.
   - For grounded native pickup/place, use interaction `{action:"pickup",target}` or `{action:"place",target,surfaceId}`. The target must have been visible in the grant's latest observation and advertise the relevant native capability. The live browser rechecks visibility immediately before invoking the real physics job. Pickup and place attempt to find and reach an interaction pose; pre-navigating to the object's coordinates is not required. A visible hint is not proof of reach, release or contact. No arbitrary invoke, project callbacks, other actor argument, scene edit, export or diagnostics.
   - `scene_job({jobId})`, `scene_cancel({jobId})`: only jobs started by this grant, status, verification and bounded role-specific feedback; no raw collision or path diagnostics. On failed, unverified navigation only, `navigationFailureStage` describes the native motion result: `planning` (no usable plan), `traversal` (execution could not continue), or `arrival` (only the projected destination was reached). For a waypoint chain this is the failed leg, not the wrapper; if there is no matching motion result the field is absent. The stage is not a diagnosis or a statement about permanent world topology. Optional bounded reasons include `PARTIAL_PATH` (a planned path ended short, not proof of walking it), `NO_PATH`, `REQUESTED_TARGET_NOT_REACHED`, `CARRIED_OBJECT_BLOCKED`, and `PHYSICS_BLOCKED`. Unknown provider diagnostics are never forwarded.
4. Observe before each new action, poll its job to a terminal result, and reacquire unseen targets. Previously seen positions are hints, not authority to interact. If `ROLE_BUSY` is returned, the request was not admitted: observe again and retry with a new request ID. `ROLE_RESULT_UNKNOWN` means a dispatched outcome may still complete; do not blindly issue a duplicate action. Re-observe and reconcile with the owner if necessary.
5. Owner revokes by `studio_actor_revoke({grantId})`; expiry, disconnect or world/runtime change also invalidates the grant. Revocation rejects new commands; an already accepted physical job can still complete. The owner can cancel its jobs separately.

The gateway scopes the permission, role-private observation history and bounded request receipts (128 actions per grant). Public request IDs never become world receipt IDs. The role sees no previous grant's or owner's last-seen history. The owner retains its existing full administrative capabilities (including separate trusted evaluation).

## Security and functional limits

This is a role-token authorization boundary for live Studio MCP, not a sandbox for the rest of an agent's OS tools or for a malicious Studio page/owner. A role identity is the actor ID in the live runtime; owner edits remain trusted. Actors may explore by walking to candidate coordinates, so physical success/failure can reveal traversability. Audio cues can reveal an audible hidden source intentionally. No arbitrary project callbacks, generic interactions, portal, capture, or headless role authorization is admitted yet; expand allowlists only with per-action input/output review and negative tests. A role grant does not provision a model or share a second role's conversation; provide each model its own token, prompt, and context. The evaluator is trusted and separate, not exposed to role clients.

## Verification

`tests/mcp/actor-role-registry.test.js` checks immutable ownership, expiry/revocation, runtime generation, grant-local memory, target/job authorization and request namespaces. `tests/browser/actor-role-handoff.spec.js` opens a production browser scene and actual HTTP server with two independent bearer clients; tests cross-role, cross-world, diagnostic, owner/dev/file endpoint denial, job replay, revoke, disconnect and physical acoustic handoff against the independent 6-part evaluator. Scripted policies are a protocol regression, not LLM performance.


Actual independent-model trial: [PC2 evidence](../evidence/actor-scoped-dot-sol-2026-12-23.json). Dot (west) and GPT-6.2-Sol (east) used separate contexts and distinct actor bearer clients, 110 calls, 20 verified jobs, 2 failed navigation jobs and 1 rejected request, independent 6/6. The roles recovered using their own observations; no shared global scene state was supplied. A shared Scene job mutex still serializes physical actions. The observed contention motivated explicit safe busy/unknown receipt codes. No claim of simultaneous locomotion or sandboxing the models' host tools.


Follow-up: [parallel depot](../../examples/parallel-depot/README.md) now admits disjoint scoped actor navigation/native pickup/place into one bounded shared history cohort. The earlier independent-model trial above used serialized physical commands. New role actions move concurrently, but terminal receipts wait for common commit; owner editing and arbitrary callbacks remain exclusive. See the fixed-step/production HTTP evidence.


Role waypoint chains are now available as `navigate_route` (2–8 world-coordinate positions), counted per leg against the grant's 128 action budget. Each leg replans from actual position and stops on failure/cancel. Results expose only bounded completed/requested counts and safe passage/route failure categories; `motionPhase: waiting-passage` is own proprioception. See [service passage](../../examples/service-passage/README.md) for limits and physical evidence. The shared cohort terminal commit barrier remains.
