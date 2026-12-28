# Life creation studio (M3)

A single actual Life environment screen `creation_studio_display` in `creation_studio`, with separate trusted Node workbench, immutable PNG publishing and reviewer rights. No new render loop, no raw mesh/renderer from SDK, no Modal paid resources. The display source is passive pixels. It never interprets uploaded HTML in the player page.

## Run

Build the production player once with `npm run build` (and `npm run libraries:build` if its local cache is missing). The following launchers use the built Life player, not a cold Vite dev server:

- `node dev/life-workshop-host.mjs [owner-private-directory]` launches a dedicated **controlled local Chrome** browser with the actual Life page. It installs a same-origin main-frame binding, not a public authoring endpoint. The terminal is the trusted local operator. Ordinary separately opened Life pages intentionally show unavailable.
- `draft PATH` writes a static HTML file to the author’s private workspace (existing workspace HTML/CSS sanitizer). `publish` captures an immutable version and returns its hash, without showing it. `show [hash]` explicitly grants only the public display for 60 seconds. `hide` revokes. `review approve|changes-requested` explicitly sets a manual verdict on a separate reviewer version after reading its authorized PNG. `quit` closes everything. The CLI is not an autonomous paid agent or physical actor bridge.
- `node dev/acceptance/life-workshop.mjs` validates the actual Chrome private workspace, deterministic author adapter, owner-bound authenticated HTTP MCP roles, separate reviewer policy process and persistent receipts. `--life-page` adds the actual integrated Life viewport, checks real poster pixels on grant, revoke, and expiration. No arbitrary ordinary browser gets any owner credentials.
- The fixed Playwright suite includes `tests/browser/life-workshop-display.spec.js` and reuses its existing loopback production webServer via `--life-url http://127.0.0.1:PORT/apps/life/`. It does not rebuild another client or start a new workflow. Five screenshots are saved in the test output directory, containing baseline, publication, private edit, explicit revoke, and expiry.

## Integration

`withLifeWorkshop({directory,browser,roles,authorRole,reviewerRole,onDisplay},serve)` keeps private rendering in a dedicated headless browser, borrowing an explicitly supplied separate workspaceBrowser or owning and closing a temporary renderer (workspaceBrowserOptions configures launch). It holds a single owner/world/author writer lock. The Node caller supplies opaque role objects from existing authenticated registry; world and owner must match, reviewers must be distinct. Only the host can operate private workbench/publish/grant. `api.frame()` returns PNG only during the active screen grant, and `api.registerActor(server,role)` registers appropriate existing pair-specific review tools, not private or owner operations. Host event callback receives a boolean after grant or revocation/expiry; a visible role revocation is checked within one second while a grant is active (no idle polling). Review grants have separate capability and cannot read drafts. Reopen restores draft and reviewed history but never resumes screen authorization automatically.

`bindLifeWorkshopPage(page,{origin,pathname:'/apps/life/',capture:()=>api.frame()})` is invoked only by the Node host. It returns an async notify function and exports a narrow no-argument screenshot function to the trusted page. The browser attaches with `mountLifeWorkshopDisplay({scene,onStatus})` only if the frame binding is present; states are `published` or `no-signal` after actual texture swaps. Missing host is `unavailable`. The caller displays the state at `#workshop-status[data-workshop-state]` and disposes the mounted handle on page exit. The scene surface ID is authored in the environment, not derived from an untrusted role request. The local SDK method `scene.attachDisplay({id,width,height,capture})` rejects unknown, duplicate, unrelated or headless surfaces. No frame bytes or credentials enter project checkpoints. Explicit grant loss cancels stale in-flight captures and switches to fallback.

The reviewer process is a deterministic visual policy, not an LLM; it evaluates the actual PNG palette. The workbench host does not implement resident pathfinding, generic browser pairing or an autonomous physical interaction and does not claim those capabilities.

## Integrated acceptance evidence (PC2)

With the actual five-place Life production page, the test uses public OrbitControls to pan/zoom toward the real screen and keeps the same camera through the checks. Far-view fog changes the output color of the PNG (so comparing only source RGB is not reliable). Close-up fallback dominant RGB (23,45,38), published poster RGB (18,61,100); independent source PNG reviewer verifies the original blue palette. In the fixed browser test, 6155 actual canvas pixels in the room region acquire the blue poster. The private draft edit changes 0 of those pixels; explicit revoke and expiration each change 0 relative to fallback. The browser has zero contexts after cleanup. The production browser spec passed on PC2 in 17.3 seconds (25.8 seconds including the standard build). No screenshot-only status substitution.

### Optional resident-readable caption (trusted host only)

A host may supply `screenScene: () => currentManagedScene` and explicitly publish
`author.publish({publicText:'visible caption'})`. The same isolated Chromium
static render must contain that exact text in a visible viewport text range
with non-transparent, contrasting text and unobstructed hit samples before
the PNG is captured. This is an owner-approved publication caption, not OCR,
unrestricted DOM inspection, or a claim that every glyph is recognizable.
The immutable version binds the caption and its frame hash; old publications
without a caption remain valid but cannot be read as text.

`author.authorize(version, ttlMs, {readers: [exactAuthenticatedRole]})` opts in
specific live resident roles from the same owner/world/session. By default
there are no readers and no public text. `readScreen(role,{signal})` checks
the exact managed actor and authored front surface, reading distance, view
angle and real physics occlusion before and after the asynchronous
publication read, with all grant/scene/role identities rechecked. Revoking,
expiring, closing, or replacing the environment invalidates access.
`residentScreenObservation(proof)` yields only display identity and bounded
public caption, untrusted data rather than instructions or a success receipt.
No draft, source, screenshot, credential or publication hash is sent to a
resident model. A new host must explicitly grant access again. This is an
optional trusted host adapter, not automatic registration in Hosted Life.

For an embedded Hosted Life host, construct createResidentScreenReader with
its actual authenticated registry and exact reader roles. Give its screenScene
resolver to withLifeWorkshop, attach the live workshop only during its serve
callback, and pass the branded service as screenReader to
withResidentShiftHost (or the trusted Node startLifeHttpHost composition).
The host rebinds on real scene recovery, detaches on close, and only reads at
a reserved model decision, outside the world mutation queue with a one-second
local deadline. The exact opaque proof and its role, grant, scene and physical
visibility are synchronously rechecked immediately before the policy callback;
revoked or stale observations are omitted without a second CAS read or model
call. Data legitimately sent before revocation cannot be recalled. The model
receives only screenObservations, never recorded in memory or checkpoints. Defaults start no workspace or
renderer, accept no wire callback, and send no screen field. See
dev/acceptance/life-screen-resident.mjs for the actual embedded host and
loopback model-transport acceptance.
