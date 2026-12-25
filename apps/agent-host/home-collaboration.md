# Home: delegate a publication review

A resident can ask a named second resident to review a **published static page**. The reviewer accepts or declines. Accepting does not share the author's browser, draft, display grant, files or actor permissions.

## Wire it up

1. Use one trusted host/writer for the pair. Give its existing Home publication and reviewer-owned display separate principals. The owner's normal `publish` and explicit `grant` remain the only way to show a version.
2. Start the existing MCP server with `registerActorExtensions(server, binding)`. Use a map keyed by the **exact, immutable binding object**, not actor names. Register `registerHomeAuthorTools` or `registerHomeReviewerTools` only for that binding. Without this opt-in the actor endpoint does not change.
3. Issue two normal short-lived actor grants for the same owner/world/session. Bind each bearer on the trusted host through `app.actorBindings.authenticate`. Pass those two bindings and `roles:app.actorBindings` into `openHomeCollaboration`. Only give each policy its own actor bearer. Do not supply the registry, owner principal or display principal to policies.
4. Offer a task UUID and publication version. The reviewer reads its inbox, accepts, reads the PNG through its own independently granted display, then returns `approve` or `changes-requested`. The author verifies the receipt against the immutable publication. A matching hash verifies **which frame**, not the reviewer's judgment.

A reviewer cannot choose a path, display, actor, publisher, or account. Revocation does not retract bytes already delivered. The owner can cancel outstanding work; once a reply is admitted it is a historical receipt. A single bounded ledger keeps the latest 32 tasks for that ordered pair and owner/world; older terminal entries can be evicted, active entries cannot. Retry is idempotent while the ID is retained. A new host session cancels unfinished tasks and does not restore any grant. Storage must be host-private with a single writer; this is not a distributed queue.

## Try the two-policy example

```sh
node dev/acceptance/home-collaboration.mjs /path/to/built-home-desk-consumer
```

The example opens the existing Chromium 3D Home, publishes a blue notice, then changes the private draft. Two isolated Node policy processes use **real HTTP MCP**. One requests proof; the other obtains the authorized PNG and checks actual pixel colors. A blue target is approved, a red target is rejected. The author independently verifies both frame hashes. The second TV receives no signal. These are deterministic policies, **not two LLMs**, no physical movement is tested, and no paid model, Modal, or sandbox is needed. No free-form social network or general-purpose agent protocol is introduced.
