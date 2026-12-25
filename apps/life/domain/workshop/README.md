# Life creation studio (M3)

A single actual Life environment screen `creation_studio_display` in `creation_studio`, with separate trusted Node workbench, immutable PNG publishing and reviewer rights. No new render loop, no raw mesh/renderer from SDK, no Modal paid resources. The display source is passive pixels. It never interprets uploaded HTML in the player page.

## Run

After the Life district display plane and client hook are integrated:

- `node dev/life-workshop-host.mjs [owner-private-directory]` launches a dedicated **controlled local Chrome** browser with the actual Life page. It installs a same-origin main-frame binding, not a public authoring endpoint. The terminal is the trusted local operator. Ordinary separately opened Life pages intentionally show unavailable.
- `draft PATH` writes a static HTML file to the author’s private workspace (existing workspace HTML/CSS sanitizer). `publish` captures an immutable version and returns its hash, without showing it. `show [hash]` explicitly grants only the public display for 60 seconds. `hide` revokes. `review approve|changes-requested` explicitly sets a manual verdict on a separate reviewer version after reading its authorized PNG. `quit` closes everything. The CLI is not an autonomous paid agent or physical actor bridge.
- `node dev/acceptance/life-workshop.mjs` validates the actual Chrome private workspace, deterministic author adapter, owner-bound authenticated HTTP MCP roles, separate reviewer policy process and persistent receipts. `--life-page` adds the actual integrated Life viewport, checks real poster pixels on grant, revoke, and expiration. No arbitrary ordinary browser gets any owner credentials.

## Integration

`withLifeWorkshop({directory,browser,roles,authorRole,reviewerRole,onDisplay},serve)` holds a single owner/world/author writer lock. The Node caller supplies opaque role objects from existing authenticated registry; world and owner must match, reviewers must be distinct. Only the host can operate private workbench/publish/grant. `api.frame()` returns PNG only during the active screen grant, and `api.registerActor(server,role)` registers appropriate existing pair-specific review tools, not private or owner operations. Host event callback receives a boolean after grant or revocation/expiry; a visible role revocation is checked within one second while a grant is active (no idle polling). Review grants have separate capability and cannot read drafts. Reopen restores draft and reviewed history but never resumes screen authorization automatically.

`bindLifeWorkshopPage(page,{origin,pathname:'/apps/life/',capture:()=>api.frame()})` is invoked only by the Node host. It returns an async notify function and exports a narrow no-argument screenshot function to the trusted page. The browser attaches with `mountLifeWorkshopDisplay({scene,onStatus})` only if the frame binding is present; states are `published` or `no-signal` after actual texture swaps. Missing host is `unavailable`. The caller displays the state at `#workshop-status[data-workshop-state]` and disposes the mounted handle on page exit. The scene surface ID is authored in the environment, not derived from an untrusted role request. The local SDK method `scene.attachDisplay({id,width,height,capture})` rejects unknown, duplicate, unrelated or headless surfaces. No frame bytes or credentials enter project checkpoints. Explicit grant loss cancels stale in-flight captures and switches to fallback.

The reviewer process is a deterministic visual policy, not an LLM; it evaluates the actual PNG palette. The workbench host does not implement resident pathfinding, generic browser pairing or an autonomous physical interaction and does not claim those capabilities.
