# Powered displays

A trusted consumer uses ordinary Three.js meshes, Core semantic registration and
the optional reusable Extras `poweredDisplayPlugin`. The living-room TV and
differently shaped hall weather/notice board use the same device provider and
the existing `createDisplay` lease/renderer. Each has its own static canvas and
local PNG publication. The weather is a fixed sample, not a forecast request.

- A trusted host installs the provider once and declares per-device source IDs
  and authorization. Controls are scoped to one exact mesh and registration;
  neither a different ID nor the same ID/mesh re-registered after removal
  inherits an old control. The host owns the Core world and the control map.
- Power off immediately detaches the texture and aborts/disposes the current
  and pending leases. Power on does not automatically reopen a source. An ordinary
  source loading failure retains the previous authorized source. Revocation is terminal
  for that source in this registration; selecting it again fails. If the
  host's approval changes, call revoke/clear promptly.
- Public sources carry passive pixels. The device does not forward click,
  keyboard, session or workspace authorization, even if the underlying source
  implements input. It never constructs a browser or starts a render loop.
  Saving stores only the validated `{visible:boolean}` preference. Reopen
  reconstructs authority, registrations and textures; no source grant resumes.
- This is trusted in-process composition, not authentication or a sandbox for
  hostile JavaScript. Never expose the raw world or controls to remote guests.
  The scene's private workbench publication grant is a separate host policy.

## Reproduce

With repository dependencies installed, from repository root (replace
<consumer> with an empty absolute directory **outside** the repository):

```sh
node dev/build-sdk.mjs --core
npm pack ./sdk/typescript --ignore-scripts --pack-destination <consumer>
npm pack ./sdk/extras --ignore-scripts --pack-destination <consumer>
# In <consumer>, use the actual filenames emitted above:
npm install --ignore-scripts ./agentscape3d-1.2.0.tgz ./agentscape3d-extras-0.1.0.tgz three@0.187.0
# Back at repository root:
node dev/verify-powered-displays.mjs <consumer>
```

The gate refuses dependencies symlinked to the repository or an existing
example directory. It checks public types, Node controls, actual material/texture
identity and production Vite + Chromium pixel output. The resulting static
example needs only Core, Extras and Three. No Engine, Modal, external services
or AI models are loaded.

PC2 acceptance: Core 1.2.0 / Extras 0.1.0 from this checkout (not npm publication),
Three 0.187.0, Chromium 159.0.8154.6. Measured rendered TV / board RGB:
initial [171,87,56] / [40,121,104], TV publication [25,90,145] / unchanged,
both published [25,90,145] / [186,128,46], TV revoked [171,87,56] / unchanged,
TV switched off [24,36,49] / unchanged. Reload preserved off but restored only
the board's local sample (no old publication grant); there were zero page
errors. Node verified stale controls, independent source maps and lease cleanup.
