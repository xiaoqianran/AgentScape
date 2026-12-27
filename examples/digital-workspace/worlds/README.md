# Two private workspaces, one existing capability stack

The research station dispatch room and library archive room are distinct
author-created Environments (real geometry/colliders and separate resident
identities). Both intentionally use the local name `desk_screen`. Neither
adds an engine action, provider implementation, sandbox, browser dependency or
privilege. Each content dependency is pinned to the actual `room-content.js`
source (canonical LF line endings) and its provider ID (version 1 plus SHA-256); an owner must install
that exact trusted provider. A save is not executable source.

The existing local Chromium provider opens the same bundled offline note app
in two independent browser contexts. No arbitrary URLs, scripts, private
browser profiles, terminal commands, Modal or GPU jobs are used. The example
host derives its owner keys from the fixed test account, world and resident.
The read-only role can only capture frames from its authorized world; the
server rejects cross-world requests. The owner host alone can hand out an
agent or human `createWorkspaceControl` input lease. A role label is not
authentication, and another world is not the same owner.

Each actual managed world attaches its authored plane through the public
`AgentScape.open` + `EnvironmentPlugins` + `scene.attachDisplay` API.
The viewer is given one host-scoped PNG reader (no session IDs, server tokens,
workspace input methods or transport). The existing display provider decodes
pixels into its actual Three.js material. The small author/acceptance UI owns
local scene presentation and can save/reopen it; it does not own workspace
access. Revoking a publication clears the screen and fails late capture
results. A scene's display handle is exact to its environment/mesh/renderer.
Replacing the entire environment through WorldStorage retires the old
same-ID screen, not the other world's independent display. The service host
must separately close the old private context; a visual mesh is not the
authority for a remote workspace's lifetime.

Only the existing `displayStateCodec` boolean preference is saved. The fixed
note's private DOM, workspace session/credential, active source, input or
viewer grant are not serialized. Reopening a visible screen starts with the
local fallback, no capture. The host must explicitly open a fresh authorized
session and publish again. This is a bounded controlled note app, not a
general computer or a persisted private filesystem.

## Run the real acceptance

From the repository with normal dependencies and Playwright Chromium:

```sh
node examples/digital-workspace/worlds/acceptance.mjs
```

This builds only this source example using public Engine and Extras entry
points, starts the existing loopback screen service and production preview,
then checks actual browser DOM, texture pixel hashes, rendered screen ROI
pixels, access denials, takeover, late capture, archive/reopen, replacement,
and resource cleanup. The temporary build output is removed. CI reuses its
existing production preview; the new browser test does not build it again
or install a second dependency tree. `CHROMIUM_PATH` can select a local test
executable, not an existing personal profile.

PC2 Chromium 159 / SwiftShader: screen-interior changed pixels 20,618
(station) and 19,422 (library); unrelated world's screen changed 0 pixels
in both cases; revoked late PNG changed 0. Full canvas may include other
scene rendering changes, so the independence metric is the actual display
interior. Cross-world read/write 404, reviewer input 403; stale agent/human
leases rejected, same-name screen replacement retired old material/handle,
fresh reopened browser note initially empty, 0 contexts and page errors at
exit. These are controlled local service and actual rendered-pixel tests,
not cloud deployment or physical human interaction.
