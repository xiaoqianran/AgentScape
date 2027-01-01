# Trusted resident shift host (M4B)

A Node supervisor can open one real headless **Life district** per owner/world and give residents a read-only view. A due studio shift means “walk to the assigned work mark,” not “the job was completed offline.” This is a host API, not another CLI or a public MCP endpoint.

```js
import {withResidentShiftHost} from './apps/life/domain/residents/ShiftHost.mjs';

const owner = {}, resident = {}; // replace with identities from your authenticated host
await withResidentShiftHost({
  directory: './private-world-data', worldId: 'town', ownerId: 'owner', principal: owner,
  grants: new Map([[resident, 'life_resident_a']])
}, async host => {
  const {epoch, revision} = host.observe(owner);
  await host.schedule(owner, {epoch, expectedRevision: revision, id: 'opening-shift-1',
    residentId: 'life_resident_a', dueMinute: 15});
  // Serve your existing app until shutdown. Only return the detached view to this resident.
  await serveUntilShutdown(() => host.observe(resident));
});
```

The existing owner-scoped ResidentClock holds the OS file lock and calendar. Its embedded polling is disabled here: the supervisor's single interval advances the clock and admits at most one due shift each wake. No outstanding shift means no physics steps. A stopped host runs nothing; the next process reconciles elapsed minutes without replaying offline frames. An explicit trusted `wake(owner)` uses the same serialized lane as the timer. Only the owner can schedule or wake; a resident may observe **only their own** pending calendar rows, receipts and last committed position. Clock revision/epoch guard calendar writes; the stored receipt is the physical result, not the calendar's due status.

The host opens one existing SceneFacade from the authored district or its saved bundle. Before issuing a bounded real navigation job it persists a started intent. Successful verification requires both the Engine's verified job and proximity of the real body to the mark. The resulting scene bundle and receipt are written in one atomic owner snapshot. Readers see the last committed physical positions until it succeeds. Previously verified IDs are not dispatched again. If the process died with a started intent, the next host restores the last committed bundle and marks the job **unknown**; there is no blind retry, inferred completion, or wage. This intentionally conservative result requires operator review. The calendar keeps at most 256 active obligations. When full, the host archives up to 128 physical events with verified receipts before admitting another event. Unknown, pending and routine obligations stay active. If none qualify, admission still fails explicitly. Archived IDs remain reserved after restart.

**Boundary:** this is authoritative for clients of this host only. The ordinary browser Life player's local save is not the same server-owned world. No multi-device transport/UI, owner login, remote MCP grants, recurring jobs, needs, friendships, payments, external models or Sandboxes are added. A host must supply a private data directory and trusted authentication; do not treat a caller-supplied resident ID as an identity. Do not use this small fixed-scene store for externally imported large projects.

Regression: `npx vitest run tests/server/life-resident-shift-host.test.js` runs independent Node processes against the real district and a loopback test transport. The clock uses controlled wall timestamps; navigation and checkpoint writes are real.

## Additional verified obligations (M4C)

The existing schedule accepts an optional closed activity enum: shift (default, unchanged), break (navigate to the actor's home mark), meeting (navigate both actors to distinct studio marks and verify both bodies are present together). An activity is bound to its existing calendar event ID, so a retry with another activity conflicts. The v1 checkpoint's old shift receipts remain valid. Meeting receipts add a second verified job and position; both positions and the result commit in one atomic bundle. The owner view includes both physical proofs. A resident receives only its own receipt positions and a bounded history of shared meeting IDs and peer identity. The activity view is derived from verified receipts and calendar labels, not a second mutable store. Pending or unknown work is excluded.

Home-break history proves arrival home, not sitting, sleeping, elapsed rest or a measured biological need. The current managed district has no registered seated posture capability; the native example's separate project-level capability cannot be silently imported into this persisted scene. Meeting history proves co-presence, not friendship sentiment, conversation or autonomous reasoning. Nothing changes wages or health because a day passed offline. The same host, timer, calendar and atomic persistence remain in place.

Each real navigation has a trusted host step budget (default/max 6000 per action). On exhaustion the host cancels its own job and drains up to 240 cooperative steps before teardown. The accepted intent remains unknown on reopen, without replay or publishing partial motion. The shorter host-only budget used by the regression exercises actual SceneFacade cancellation and close, not a mocked engine. A runtime that cannot settle even after cancellation fails closed; the supervisor must terminate it rather than retry in the same running world.

## Connected Life pilot (M4D)

The source checkout now hosts a loopback-only transport. From the checkout (dependencies already installed), in a separate terminal run `npm run libraries:build`, `npm run build`, then `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort`. set the exact web origin, a private persistent data directory, and four **different**, randomly generated 32+ character tokens (URL-safe characters only). Example PowerShell:

```powershell
$env:LIFE_HOST_DIR = 'D:\private\life-town'
$env:LIFE_UI_ORIGIN = 'http://127.0.0.1:4173'
$env:LIFE_OPERATOR_TOKEN = node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
$env:LIFE_PLAYER_TOKEN = node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
$env:LIFE_A_TOKEN = node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
$env:LIFE_B_TOKEN = node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
node apps/life/host.mjs
```

Open `http://127.0.0.1:4173/apps/life/?mode=host` and enter the local host address and the corresponding token from your private operator environment. Keep the token values private; don't copy them into URLs or saves. Retain the same private config across process restarts. The operator schedules one of three predefined resident obligations, the player walks to a fixed destination, each resident token observes only their own position/tasks. These are not owner MCP credentials. Player receives three public body positions and only its own movement receipts; it has no resident schedule/receipt access. A rejecting Origin, Host or token cannot reach the world operation. This source host does not expose public or cross-device hosting, TLS or account login.

Player requests use a monotonically increasing playerVersion. Legacy checkpoints start at the saved request count. At 256 active rows, the next request archives the oldest 128 settled walk records (including unknown outcomes) before committing the new intent. The active list retains financial receipts. Duplicate request IDs are checked across all pages, including after restart. The calendar limit is independent.

Back up the **entire private host directory**, including player-walks/ and shift-history/, while stopped. Missing referenced pages block restore. Unreferenced pages from interrupted writes are ignored. Startup indexes archived request IDs in memory, so storage and index size grow with total walks. Older hosts cannot read upgraded checkpoints. The trusted studio creator now awaits a durable visit claim before requesting a proposal. A lost response still consumes the visit.

The home action 继续我的街区 opens /apps/life/?mode=host. The browser remembers the last successful loopback address and per-world, per-role aggregate counters. It never stores the bearer token. Reconnection requires authentication. A world key identifies the saved district across restarts. A changed key during polling disconnects the view. Counts begin at the first observation with the new fields. Offline time alone earns nothing.

Run node dev/acceptance/life-duo-month.mjs for an isolated 30-day rule-based simulation. It reopens the host daily, compares persisted progress, checks both residents still act, and prints blocked attempts separately from successful actions. Resource conflicts prefer the least recently served actor in the visible history, with daily parity as a tie-breaker.

The ordinary default Life route remains a separate local game. Hosted mode never loads the local player scene/physics or its localStorage save and never silently falls back on loss of connection. It renders the real static district geometry with colored capsules at committed actor positions using the existing rendering system, no simulation. The textual pose list remains accessible; WebGL initialization/context loss falls back to an explicitly labeled layout view. This is not full dynamic-object/avatar replication. Host's private single SceneFacade advances only during verified operations. Host epoch, committed sequence and player receipt version are separate from the resident calendar revision; stale epoch/version conflicts and incompatible request-ID reuse are rejected. The browser never automatically resubmits an ambiguous request. Player's movement ledger is optional on the v1 world checkpoint (older saves still read); a started operation becomes unknown after restart and its previous committed positions persist. If a previously initialized calendar exists but the checkpoint is missing, the host refuses startup rather than resetting the player or residents. This also covers a process killed between initial calendar creation and the first world checkpoint: preserve the private data directory, inspect or restore the corresponding checkpoint from a known-good backup before reopening; never delete the calendar to silently reset the town. If intentionally starting an unrelated new world, use a distinct private directory.

M4D supports player walking and resident shift/break/meeting via this transport. M4E adds the single café order and its wage. M4F supports the one physical lamp purchase and home placement. General shopping, other inventory placement, instrument and workshop features remain local-mode only; full remote 3D object replication, public networking and automatic brain-driven behavior are separate work.

## Hosted coffee transaction (M4E)

The player token alone can submit POST /life/coffee with an id, current epoch and expectedVersion. The server selects the one established morning_coffee order and life_player; clients cannot choose prices, actor, order, cup or credits. Existing M4D saves without the economy codec are initialized once with the same local-game order, three coffee beans and balance zero, preserving all existing body poses and walk receipts. Both fresh/restored scenes register the Life economy codec; a missing codec on a checkpoint already containing coffee work is corruption, not a balance-reset instruction.

The existing owner lane journals the intent, then runs a bounded real route to the station, produces a physical cup from inventory, picks it up, delivers it on the actual guest table, verifies support and claims the existing wage of 12. The entire bundle, wallet, completed order and physical receipt replace the old checkpoint atomically. No intermediate holding-a-cup checkpoint or live wallet is exposed. The player's economy projection is read from committed state only; later completed movement also rechecks current physical support before publishing. This bounded café completion requires that the completed cup remain on the guest table; unexpected loss of support fails closed rather than silently issuing or preserving a new verified publication. Future mechanisms that intentionally remove a delivered cup require a separate ownership/lifecycle contract.

Same request ID in a fresh epoch returns the original stored receipt; a new request after successful completion is rejected without consuming inventory, growing the ledger or paying twice. An interrupted intent is unknown, requires operator review, and cannot be blindly replayed using a different ID. A lost response is not proof of failure: inspect the existing ledger. The test child additionally kills itself after writing/fsyncing a candidate containing the actual cup support and wage, immediately before the existing atomic rename; reopen retains the old wallet and pose without reexecution. A separate post-rename kill before HTTP response preserves the exact paid receipt.

Multiple browser tabs with the same player token are views/controllers of one player and wallet, not distinct accounts. The render-only markers do not reproduce the physical cup; the committed proof and receipt describe the host's actual entity and support.

## Hosted lamp purchase and placement (M4F)

Only the player token may submit POST /life/buy-lamp or POST /life/place-lamp with id, epoch, expectedVersion. All four player actions share the same bounded ledger and serial authority lane; IDs cannot alias a different operation. The server selects the already configured desk-lamp product and real shop_lamp body, never a client price, ID or location. A player with insufficient funds is refused before journaling. Purchase first physically approaches the counter, verifies the lamp is on its support, charges the existing 8-credit price, and atomically saves the wallet and purchase receipt. The successful café wage of 12 thereby leaves a balance of 4 and still the same lamp on the counter. A purchase receipt is not an installation.

The distinct placement operation is only for the owned lamp. It actually picks up the lamp, drives the actor with the existing physical interaction, then places it on home_desk and checks the ON support relation. No intermediate held-lamp state is committed and no additional debit occurs. On restore, the actual purchase receipt must match the wallet ledger and installed state must match the verified placement receipt. A committed owned lamp must remain on the counter until placement, or on the home desk afterward; unexpected loss of support fails closed. All later operations recheck support before publication. Older M4E saves keep the original coffee order, wage, actor positions and receipts; no reseeding occurs.

The committed state includes economy.lamp (ownerId, price, onCounter, installed) for the player and an allowlisted objects map of solver positions/quaternions for shop_lamp, home_desk and shop_counter for player/operator. No private/raw world, arbitrary asset URL or physics control is exposed. Readers of resident scope cannot access the player economy or these object poses. Positions restore exactly in the validated scenario; quaternion comparison uses a physically meaningful 1e-6 tolerance for solver renormalization.

The real process regressions lose the purchase reply after successful commit, then recover the same receipt and balance 4. They kill the placement process either after fsync of a candidate containing actual ON(shop_lamp, home_desk) but immediately before atomic rename, or after commit before the HTTP reply. The former restores the prior counter pose, balance 4, and an unknown placement which cannot be blindly retried; the latter restores the same verified home support and same purchase ledger. Neither path charges twice or reexecutes an ambiguous placement.

## Bounded optional resident policy

A trusted embedded host may set `autonomy: {policy, policyTimeoutMs: 25000}`
(or use the existing default rule/utility/goap/duo modes without a callback).
The callback has a 25-second wall-clock decision deadline by default, bounded
to 1–60000 ms when explicitly configured. The host sends a detached planning
view and by default accepts one available action ID. A failed connection, malformed
reply or timeout may select the current plan's local fallback; pause, close,
or stale world/clock revision **discards** the old decision instead.
A normal admitted physical job still runs through the original serialized
world and receipt path.

Timer and manual wakes independently service the clock and at most one due
physical obligation, even while the optional model is waiting. A manual
wake that admits a new decision waits for its bounded result; a second wake
during model I/O services the obligation lane without joining that model wait.
The timer never holds its pending bit across model I/O. No missed simulation frames, already committed physical jobs, or retired
suggestions replay after a host restart. Current
committed-sequence and calendar-revision checks still run before execution;
crossing a game-minute boundary can discard a stale prompt. At the normal
time scale (60 real seconds per game minute) an ordinary bounded response can
complete between revisions; highly accelerated clocks should use a rule
policy or accept this conservative invalidation.

Before dispatch, the host reserves one actual in-process transport slot
and one durable daily model-call budget (24 per day). A cancelled reserved
attempt is not refunded. If a noncooperative callback ignores cancellation,
its unresolved underlying promise retains that one slot for the configured
callback identity, including a same-process host reopen. Further fresh
decisions can use local fallback without starting or charging another
transport. Late success or rejection cannot commit the retired proposal and
releases the slot only when the actual promise settles. This is a bounded
waiting/concurrency guarantee for promise-returning callbacks, not preemption
of arbitrary synchronous JavaScript or a guarantee that an external provider
stops processing after a network abort or process exit.

Real regressions in `tests/server/life-policy-lifecycle.test.js` exercise
separate timer-only and manual-only physical home-break arrivals during a
nonresponsive policy, pause/close/reopen, repeated fallback without duplicate
transport/wage/purchase receipts, late rejected and valid old replies, an actual
24-call cancellation budget and next-day recovery, a calendar-only stale
revision, and a delayed healthy choice that physically navigates to Studio.
No paid external model is used.

## Open-ended resident policy

Pass `autonomy: {openEnded:true, policy}` to `withResidentShiftHost`.
The callback receives A's view and an abort signal. It can return one JSON
proposal each turn. Existing hybrid, rule, utility, GOAP and duo modes keep
their previous planning logic. A mandatory return home or rest skips the
callback. At other times the open policy has no preferred activity or fixed
agenda. Invalid proposals, timeouts and exhausted budgets fall back to waiting.

The `exploration` view uses horizontal `[x,z]` coordinates for the current
position, forward direction and landmarks. When available, `sight` gives
the radius in metres and horizontal angle in degrees. `ambient` reports the
scene's public weather, daylight and optional temperature. The host limits
`visible` to 16 authorized objects in the actor's current field of view.
An absent object may simply be out of sight.

| Proposal | Meaning |
| --- | --- |
| `{"actionId":"wait","intention":{"goal":"Find a quiet spot","note":"Try the west side"}}` | Pick an eligible action and set or revise a private objective. |
| `{"moveTo":[-8.25,4.6],"rememberAs":"Lookout"}` | Navigate to a point in `exploration.bounds` in horizontal metres. Save the name only on verified arrival. |
| `{"returnTo":"Lookout"}` | Navigate again to a previous waypoint. Recheck the path and the actual position. |
| `{"trySteps":[{"target":"west","name":"open","partName":"lift"}],"learnAs":"Raise"}` | Try a sequence assembled from `exploration.visible[].operations` and remember it on success. |
| `{"repeat":"Raise","targets":["east"]}` | Bind each numbered slot of a saved procedure to one distinct currently visible object. |
| `{"actionId":"creation_studio","brief":"Make a signal visible from afar"}` | If `exploration.workshop` is offered, request a design trial after verified arrival. |

Every form can include `intention`. Omission preserves the current objective.
Use `null` to drop it. Goal and note are single lines of up to 240 and 360
characters respectively. Statements of intent have no effect on rewards,
ownership or verification. A separate catalogue growth goal uses its original
listed-action format in a different proposal.

The host saves up to 12 named places and 8 procedures for the same world and
actor. Reusing a name replaces its entry after success. The most recent
physical trial in the policy's history includes its proposed steps by slot.
Failed attempts are rolled back before the next decision. Job IDs stay with
the host. The operator and the configured open policy see the private journal.
Changing to hybrid hides it from the callback and preserves it on disk.

### Optional operations and trials

The ordinary CLI supplies public district landmarks and visible fixtures.
To enable mechanical experiments, supply `autonomy.affordances` with
`objects`, `recipes` (possibly empty), `authorize({actor,target,request})`
and `allowPart({actor,target,name,partName})`. Both grants must synchronously
return true. A null request checks visibility and each exact invocation is
checked separately. Only visible, unlabelled, actor-accessible articulated
parts qualify. A proposal has up to 16 steps on 8 distinct objects.
The host compiles the slot sequence with its own checks and requires a new
verified physical job for every step. A stored procedure contains no object
IDs, code or grants. See the [runnable example](../../../../examples/open-resident/demo.mjs).

For design trials, set `autonomy.invention` to
`{acceptBrief:true, propose, onResult}` with a trusted
`createLifeStudioCreator` adapter and independent test cases. The one-line
brief of up to 360 characters goes to the creator with the visit identity.
The resident's private notes and history stay out of this request.
It consumes the existing one-claim-per-resident-per-day allowance.
The journal records the brief and review status. An interruption after the
claim leaves it consumed and marks the missing result `unavailable` on reopen.
Publication and installation still require independent approval.

Run `npx vitest run tests/server/life-open-resident.test.js` for headless
round trips and `npx playwright test tests/browser/life-open-resident.spec.js`
for the loopback CLI and operator/player views. Both run without a paid model.

## Content-bound resident work

`districtActivities.js` owns the default district's work effects, availability,
agenda and goal edges; the resident's search, scoring, memory and execution
queues are shared. `work_cafe` remains the legacy saved activity key, even when a
trusted host binds another workplace. No new planner action ID is needed.

The optional in-process `workContent` option on `withResidentShiftHost` has three
parts:

- `binding`: version 1, station/interaction point IDs, instant production recipe
  (product, existing asset ID, ingredient quantities, world-axis output offset),
  bounded initial stock and capacities, customer, ordered delivery tables with
  top surfaces, wage, order prefix, optional aisle exit position.
- `objects`: bounded model/recipe data for the extra workplace and delivery
  fixtures, installed only on a new world. The resident point is authored in
  the station's local coordinates and resolved from live physics on use.
- `authorize({actor,target,productId})`: trusted host grant for the complete
  activity, separate from persisted content and never exposed to models.

The new binding must use a distinct station, product and order prefix. The
player café remains intact; the new workplace shares the existing Commerce
inventory, order and LifeEconomy settlement implementation, not a second
ledger. Reopen requires matching configured recipes, wage and stock capacities;
authorizations are supplied afresh. A legacy café without a local interaction
point uses the same local-to-world transform fallback, never a world offset.
A blocked or revoked attempt rolls back the partial world, including materials
and receipts. A completed wage is tied to the delivered order and independent
verified physical placement; it does not claim that money is a physical result.

See the actual lamp-repair workbench and default café acceptance in
`tests/server/life-content-work.test.js`. This is a trusted assembly seam, not a
public arbitrary activity scripting API or a migration of saved businesses.

## Resident memory boundary and storage direction

Keep the existing typed ResidentMemory summary and the committed world snapshot as
the behavior contract. Memory is not a second authority for economy, location,
skills or permissions. A failed or pending action remains distinct from a verified
outcome; a remembered wallet value never grants a purchase. HomeMemory is an
opt-in episode adapter with its own documented v1 format, not a replacement for
Life resident summaries.

For durable long histories, prefer one optional host-owned SQLite projection of
committed events, using trusted account/world/branch/resident scope, gameMinute,
a stable event ID and a separate commit sequence. The host must gate reads before
retrieval and revalidate evidence IDs before use. Forks need ancestry and commit
watermarks; recovery must not revive erased text, derived summaries or vector
records. An outbox or unified atomic event commit must make the projection
rebuildable without inventing events. Browser/local saves continue to work
without the Node SQLite provider. Keep FTS5, vectors, and advanced memory
providers optional; retain full-history reads when a recent-window query misses.
A transient computer is not a memory authority: persist verified experience and
explicitly saved works independently of the compute session.

### Bounded dynamic-use episodes

When the host installs its optional `autonomy.affordances` catalog, each committed
dynamic use adds one typed episode to ResidentMemory's optional `useEpisodes`
v1 index. It records the exact target/recipe/version action key, game minute,
decision source, and either the actual verified job IDs or a blocked reason.
The host writes it together with the same committed world bundle and resident
state, after restoring the prior world on a blocked sequence. Neither the
policy nor a remote client can submit a memory event.

The index retains at most 64 episodes within the last 30 simulated days. Every
committed resident outcome prunes it, including ordinary waiting and rest.
An idle/reopened checkpoint can still contain expired rows until the next
actual commit; both historical queries and detached owner/own-resident
projections exclude them against the current authoritative game minute.
A query for an older as-of time cannot recover episodes outside that window.
The standalone eight-entry history and daily summaries retain their existing
compatibility and are not a claim of complete erasure.

The index is not a complete transcript, vector database or proof of current
physics. Its world key and resident ID are checked against the private saved
host scope. Legacy v1 checkpoints without the optional index remain readable;
their recent, in-window typed history is a fallback, not a fabricated set of
old indexed job receipts. Verified fallback requires the same actual engine
job-ID format and distinct IDs; legacy malformed IDs remain plain history,
not verified recall. Older strict readers may reject the new optional field,
so back up before downgrading.

Live affordance discovery still performs visibility, recipe version and actor
authorization checks first. A successful dynamic use cools down for 180 game
minutes, a blocked one for 60, even after the eight-entry recent history has
rolled over. The key is the stable named target ID and recipe/version within
the scoped world/resident; replacing an asset under the same logical ID keeps
its cooldown, while a distinct station needs a distinct ID. Live permission
and physical verification are always independent of recall. Only currently
eligible offers reveal their last known minute and outcome to that resident's
planning view. The player view omits private memory;
a different resident/world cannot borrow the index. A known episode never
grants access, replays a prior job, or claims that the object remains as it was.
No database, model provider or new Engine component is required.

`tests/server/life-use-episodes.test.js` exercises two independently saved
districts with authored wind-vane and flood-gauge devices, real solver-verified
cycles and nine physically blocked uses apiece. The original outcome leaves
the short history but its cooldown remains; another version works, a fresh
host epoch reopens the save, a later simulated day permits a new action, and
revoked access cannot use remembered evidence. Scope/future/format corruption
is rejected, and migration from an index-less checkpoint only records a new
actual committed use. Advancing idle time past both retention boundaries then
committing ordinary actions preserves a recent episode before pruning the
final expired one, without resurrecting old as-of results.

The Dec 27 CPU experiment used synthetic 10,000 residents with 24 events each:
scoped recent-128 SQLite measured 34.81 MiB, P95 0.425 ms; optimized FTS5 measured
133.78 MiB, P95 5.442 ms. On a single resident with 10,000 events, a recent-window
search missed the only old evidence, so it is not a substitute for history.
These are prototype measurements, not production Life capacity or proof of
provider integration. Do not add a new mandatory runtime or change persisted
schema until independently tested against restore, fork, deletion, identity and
verified outcome contracts.

This refactor retains the existing serialization and validation boundaries.
Windows PC2 / Node 24.24.0 targeted measurements (microbenchmarks, not end-to-end
world speed): 576 successful snapshot writes no longer run the post-rename
temporary-file deletion; median batch-average write latency 3.447 → 3.078 ms
with overlapping run ranges. At 256 synthetic calendar events and receipts,
the actual restored-host operator observation median was 1.017 → 0.893 ms,
with owner/player/A/B detached observations matching except ephemeral epochs.
Home v1 restore of 64 valid records, two paired runs of 8 × 20,000 operations,
showed 9.4–14.6% lower median restore time after hoisting record schemas;
the callback snapshot isolation was kept unchanged.

For Life plan and advance, 4,800 generated valid state sequences matched baseline
outputs exactly. Nine interleaved A/B batches per path (30,000 plan / 6,000 short
advance / 2,500 30-day+practice advance operations per batch) gave median
4.228 → 1.348 µs, 45.034 → 19.982 µs, and 157.423 → 85.206 µs respectively.
The public remember helper still deep-clones; only the internal staged update
skips a redundant deep copy before the existing strict schema parse. Shared
machine loads vary; these figures do not extrapolate to complete simulation.

## Trusted studio handoff

Use `createLifeStudioCreator` after a verified studio visit. Pass its original in-process report to `approveLifeObject(report, {expectedDigest, authorize, id, position, allowUse, effect?})` with an independently reviewed digest, a fresh target ID, a placement and a live access policy. The one-slot mechanical draft must declare exactly one `purposes: [{need, recipe, version}]` entry for its trialled recipe. It is a hint, not a grant. A multi-object work instead declares `{need, recipe, version, slot, group}` on each participating mechanical model; every role needs its own independently checked physical interaction. The host translates the tested layout to the chosen anchor and gives the work a fresh group; first member ID = anchor ID, subsequent IDs = `anchor_slot`. If any member intersects an obstacle the entire installation is discarded. A visit permits one claim and one entire work; only the latest claim may install. For old purpose-less instrument proposals `approveLifeInstrument` retains its original enjoyment hint.

By default a physical success grants **no** resident benefit. A trusted host can pass `effect: {policyId, requiredCheck, enjoymentDelta}` (integer 1–20). The installation binds the terms to the exact target and reviewed recipe/criteria digest. The current live job, actor, target, physics evidence and permission must still match at settlement. The receipt can be read after reopening but cannot be spent again. Effect policies and access grants are **not** persisted. This is a game rule about enjoyment, not a physical measurement of curiosity, energy, or emotion.

For paired residents, an unseen, visible, permitted object addressing an existing profile interest now receives the same curiosity novelty as an unvisited district activity. At equal scores an in-reach object needs no approach. Known, denied, hidden, exhausted and recently used/blocked cases do not get this new-object preference. Perception is not proof that a route or joint is unobstructed: an attempted action may still fail, with no benefit.

In the reproducible [shadow theatre acceptance](../../../../tests/agent-host/evolution-life-object.test.js), B sees the fixture at 1.478 m. Formerly a new workshop visit scored 120 while the new theatre scored 69.8522 for the same interest. Both now score 120 and the in-reach option wins the tie, without naming the theatre in the planner. On PC2 the restored lift coordinate was 0.403739 m with and without the live effect policy (+7 vs +0); the physical stop yielded 0 m and no award. The author is a deterministic test provider, not a live model call.

Supply the returned catalogue as `autonomy.affordances` when reopening the district. `composeLifeObjectCatalog([first, second, ...])` (legacy alias: `composeLifeInstrumentCatalog`) combines original approved adapters (up to eight installations per world), shares identical versioned recipe implementations, and keeps target permissions independent. New installs require a real runtime-ready asset and native collider placement without external penetration deeper than 5 mm; a resting floor contact is allowed. Trial success does not guarantee target placement or subsequent live access. The v2 installation stores the reviewed report/draft/recipe references, authored need when present, placement, actual bundled asset ID, resource byte SHA-256 and portable definition SHA-256 atomically with the world. Reopening an exact previous approval never reinstalls a removed object. Older single-entry saves remain readable; when extended the old row retains its original fields without a fabricated v2 proof.

Existing devices do not require a surviving in-process approval to reopen. A trusted host may supply an ordinary recipe catalogue and live authorize policy matching each saved target/version; v2 devices also require the exact normalized recipe/criteria hash and saved resource/definition hashes, independently of an asset ID string. A structurally valid rehashed package containing a different resource under the old ID cannot authorize that device. These are local consistency checks against the trusted installation row, not a signature against an owner rewriting the entire checkpoint. Legacy rows can bind only their saved actual asset and enjoyment purpose with a matching current trusted recipe; they do not acquire an invented historical content hash. Each trusted scene open or committed rollback binds the exact current entity record, not a future record sharing its ID. A live removal and same-ID/same-asset reconstruction cannot recover that binding. Restoring the saved exact device in a new trusted scene is a fresh bind. Absent, removed, replaced or revoked devices are unavailable independently of the other devices. The save contains no permission callback, installation grant, provider credential or executable code. A copied report/catalogue or one from another world cannot authorize installation. There is no public HTTP approval operation.

`tests/agent-host/evolution-life-collection.test.js` proves two actual visits and two independently approved instruments in each of two separately saved districts, reopening the installations, independently scoped physical jobs by B, legacy extension, duplicate and cross-world rejection, idempotence, and real blocked placement without a changed checkpoint. These are synthetic creator proposals with actual isolated physics trials, not claims of model authorship or autonomous learning.

### Resident-led trials and learning

`withResidentShiftHost({..., autonomy:{policy,affordances,emergence:true,invention:{propose,onResult}}}, serve)` enables the optional loop in the same Life host; omit systems you do not need. `propose` is the function returned by `createLifeStudioCreator`, not a grant to modify the world. The host reserves one attempt sequence per resident per simulation day **before** calling the provider; one world-level handoff can be current at a given minute. It derives the problem from the resident's own current blocked object use, or an independently reproduced procedure. No user brief, owner history or other resident's private state is supplied. The bounded creator can receive rejection feedback and revise. `onResult` receives a private review artifact, never a publication event. Losing an unapproved artifact does not refund the claim.

A pupil must see a live authorized teacher and use a different compatible target. Explicitly grouped, uniquely bound multi-object works require a share grant for **each** source/destination role. An unlabelled hypothesis is limited to a single compatible mechanism, not a search through every combination of objects. Physical failures, stale or replaced objects, or revoked step grants produce no new learning. A pupil may propose fewer steps on a higher/different recipe version, but must pass the teacher's original isolated world, criteria and cases; fewer verified jobs is a step-count improvement, not a latency claim. Reopening preserves verified episodes, interests and goal progress, not live teaching grants or unapproved proposals. Durable authorization to execute a skill still comes from the host's approved catalogue; a past observation never creates a permission. The optional Node host is the entry point, not an auto-enabled browser service.

Interests grow from checked physical experience, not a model's description. Residents can choose or abandon bounded multi-day goals from currently available actions. Unlabelled experiments require host-approved recipe primitives plus physical, target and experiment permission. Social learning requires a live demonstration, permission to share and a new independent job on a distinct target; the demonstration itself is not persisted as an executable grant. Use `composeLifeObjectCatalog([approved],{authorize,experiment,share})` when transferring an installed procedure to other objects: `authorize` here is for other objects only, not a way to override the installed target's own policy. The ordinary catalogue is still sufficient to use existing saved works.

A shorter revision is compared on the original approved work and trial layouts, not on a substitute object chosen by the pupil. This comparison needs the original trusted catalogue; absent or ambiguous provenance yields `not-comparable`. Only verified steps are compared; this does not measure general creativity or physical efficiency. Tests use deterministic proposal providers with real headless physics unless explicitly labelled live-model.

## Optional physical environment sensing in Hosted Life

A trusted local host can supply `autonomy.surfaceAcoustics: {surfaces, sources?}`
using the existing `mountSceneSurfaceAcoustics` configuration, together with
`autonomy.affordances.availability` same-target wetness limits. The host mounts
the actual district after its objects are installed, and registers the existing
versioned surface codec. It does not add a second weather model. Authored
weather still comes from the world's existing environment timeline; the local
HTTP transport gains no weather-edit or private sensor endpoint.

Every saved physical action checkpoints the current mounted wetness with the
same owner scene bundle as the committed physical result. Closing/reopening or
rolling back to the previously committed bundle disposes the old mount and
binds fresh exact managed instances against the saved configuration. Saved
state does not authorize a recipe or make a hidden object visible. Existing
actor perception and both target- and step-grant checks remain independent.
The host must continue supplying a matching surface configuration; an invalid
or mismatched configuration rejects rather than silently substituting data.
Without the optional config, old/ordinary Life has no sensing mount or new
extension data. A previously saved extension remains inert; its last modeled
value is preserved but cannot satisfy a live condition until explicitly
mounted again. There is no wall-clock weather catch-up: moisture changes only
on actual fixed simulation steps, not while the host is idle or offline.

The real authority-checked Hosted test authors rain in the owner's closed
world via the existing timeline API, then reopens the actual ShiftHost. The
exposed spectrum bench reaches 0.393469 moisture after 600 steps while the
physical awning keeps the other at zero. Only the sheltered bench remains
eligible; the resident completes its real guide articulation, and the next
canonical save contains the increased exposed moisture (about 0.4674 in the
observed run). A real local Hosted HTTP restart sees the same history without
new grants or replayed jobs. Removing the sensor config and withdrawing live
permissions both prevent sensor-conditioned work. Another actual scene rolls
back a blocked action and then performs a different allowed physical recipe
in the same host after remounting. Run:

    npm exec -- vitest run tests/server/life-environment-sensing.test.js

### Explicit local, near-field decisions

A custom Life host can mount an existing planter and bind its same-target
purpose to `{target, recipe, version, kind: 'planter-water', maxWaterL}`.
`residentAffordances(...).actOnObservation(scene, actor, state, minute, waitJob, scope)`
ranks normally, then explicitly probes authorized candidate conditions in order.
It executes the first candidate with a usable reading for every bound condition,
or returns `null`. Returned `{action, use}` reports the actual recipe outcome;
selection alone is not a physical receipt. Ordinary rank, model transport,
Hosted Life defaults and save formats do not change.

A planter with a live vertical probe exposes only the targeted modeled soil
water (litres), not the tank inventory or valve state. Actor view plus a clear
ray to the sample point at ≤1.5 m is required. Zero is a measurement;
unmounted, hidden, out-of-range or replaced is unknown. This is not a camera
inferring soil moisture. A sync reading's tick is descriptive, not a lease:
the local policy rechecks the condition on use. An async public-screen caption
instead retains its separate grant, visibility and deadline checks until final
transport. Neither past observations nor captions prove a physical job.

## Optional supported rest

A trusted owner may opt into physical rest by providing
`autonomy.rest: { definitions, authorize }`. Each definition contains the
approved declarative asset recipe, placement, mode (`sit` or `lie`) and
local support slot; `residentRestFixtures()` in ResidentRest.mjs supplies
optional example objects. The actor-specific authorize callback is consulted
before inspecting/selecting a known support. These are **not** new default
district assets or general remote grants. The service is loaded only when
configured. Existing worlds bind only already provisioned matching assets;
author them via the owner's content creation path. The example seat leaves
clearance for the home's carrying route in new scenes. Opening a saved world
never reinstalls a missing fixture or relocates an authored support. A live
same-ID replacement invalidates the host's exact record binding, including a
replacement with identical colliders.

An optional rest decision physically navigates to the slot, invokes the
existing seated or bounded lying controller, checks support during a short
fixed-step dwell, then verifies the standing exit. A valid recorded
`history[].rest` contains the target, mode, all three verified job IDs and
measured support points for the actual entry, plus explicit standing exit.
A blocked approach, support loss or blocked exit earns no rest receipt or
recovery credit; the host rolls back to its prior committed scene. Successful
physical rest adds recovery exactly once in the same atomic state commit,
independent of the legacy home waypoint. Reopening or disabling physical rest
cannot credit that history again. Legacy
no-proof rest history does not yield physical recovery when opted in.

The actor's locomotion body remains an upright kinematic capsule at the
approach stance. The visual rig is aligned to the real support and major body
segments are clearance-probed; raycasts verify actual support beneath the
torso/hips/head/feet. This is **not** a load-bearing articulated humanoid or a
force/impulse contact claim. A successful episode ends standing, and no
indefinite pose or private actuator callback is serialized.
## Optional verified resident effects

A trusted local owner may add `autonomy.affordances.effectPolicies` alongside
the existing recipes. An exact, already admitted recipe is required; a GLB
purpose or an authored candidate recipe does not grant benefits.

```js
// approvedRecipe and ownerCriteria come from the trusted host configuration.
// Use the existing identity calculation on the normalized admitted recipe.
const {sha256}=recipeIdentity(compileSkillRecipe(approvedRecipe,ownerCriteria));
const effectPolicies=[{
  recipe:approvedRecipe.id,version:approvedRecipe.version,recipeSha256:sha256,
  policyId:'calibration_v1',requiredCheck:'raised',enjoymentDelta:8
}];
```

`recipeIdentity` is exported by ResidentInstallations.mjs and
`compileSkillRecipe` by application/skills/SkillRecipe.js. `requiredCheck`
must name an explicit physical interaction acceptance check in the approved
recipe's criteria. One policy per exact version is accepted. The current
policy deliberately supports only a bounded positive integer enjoyment delta
(1-20) and does not replace the existing physical-use energy cost.

After all actual recipe jobs and acceptance checks pass, a one-shot
process-local ticket binds the matching live physical job to the resident,
target, world, revision and simulation tick. The same trusted host checks
the current grants again at settlement. A changed scene, revoked grant, wrong
actor, stale revision/tick, missing evidence or replay produces no benefit.
A successful physical operation is recorded independently of any benefit.
The committed history's optional `use.effect` contains the policy and recipe
digests, criterion ID, job ID, revision/tick and requested/actual clamped
delta. History is data, not a ticket. The normal single owner checkpoint
writes the next resident state and scene bundle together; reopening never
replays these effects. No extra state store or external service is used.

This is an explicit game-rule benefit, not a measured subjective or biological
experience. With no policy configured, ordinary verified use retains its
legacy energy cost and unchanged enjoyment. Resource conservation,
cross-object transactions, and real-world side effects are not part of this
feature.

### Resident commitments (opt-in)

A trusted operator may supply `autonomy.commitments` alongside the existing affordance catalogue. Example definition: `{id:'level_optics', recipeSha256, requiredCheck:'raised', min:0.40, max:0.60, days:2}`. The digest covers the existing approved recipe **and its criteria**. The checked part is selected by that recipe, not by an object ID or a model-authored predicate. The implementation accepts a single-slot articulated recipe. Every operation must produce a fresh verified physical job on that same target (in recipe order); the final operation is the direct joint monitored by the existing SceneGoal. The host rechecks authorization for all operations, not just the measured part. Units are the joint's native coordinate (metres or radians). In research mode an optional physicsTicks field records actual elapsed simulation ticks, including work performed before a rollback, separately from the action result; it is not a game-time, energy or payment rule. There is no new engine ABI, action privilege, model call, or automatic reward.

An unfinished commitment increases the rank of currently perceived and authorized matching offers; it cannot bypass rest, cooldowns or resource arbitration. Only selecting and attempting an offer writes a resident commitment. Progress is at most one newly achieved day per definition per game day. The baseline comes from the visible target; the endpoint must be the same resident's new settled physical job on the same target and part. Holding a prior pose, a blocked job, a lost grant or a replaced entity earns no progress. The owner and resident can see their own scoped summary, not a replayable receipt. Old saves and the original optional three-day piano/social goal are unchanged. A process killed before atomic checkpoint replacement leaves the last committed world and summary; on reopen it replans from today’s offers, not an unfinished command. This is not an offline autonomous simulator or arbitrary sensor-causality evaluator.
