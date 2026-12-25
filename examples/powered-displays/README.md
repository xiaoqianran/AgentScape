# Powered displays

A trusted consumer uses normal Three.js meshes, the existing Core plugin contract and the existing Extras display. The living room TV and hall weather board each get the **same** `setPower(boolean)` behavior. Their canvas content differs; weather is a fixed local sample, not a forecast request.

- The host installs `displayPlugin` once and mounts each mesh. The `powerPlugin` depends on its `display.surface` capability. Core owns semantic registration/discovery; there is no parallel device registry, renderer, Engine dependency or provider.
- Each button gets a closure for **one** mesh. It cannot choose another target or survive uninstall/reinstall. The host retains the Core world and controls; it can publish inert observations without handing out these functions. This is an in-process trusted consumer pattern, **not** authentication or isolation of hostile JavaScript; never expose the raw world or control map to remote guests.
- Saving stores only the validated `{visible:boolean}` preference per device. A page reload constructs fresh registrations, controls, textures and authority. Existing display state codec rejects extra fields. Removing the example restores the borrowed material and its previous visibility; the host owns mesh, renderer and DOM cleanup.

## Reproduce

With repository dependencies installed, from repository root (replace `<consumer>` with an empty absolute directory **outside** the repository, already created):

```sh
node dev/build-sdk.mjs --core
npm pack ./sdk/typescript --ignore-scripts --pack-destination <consumer>
npm pack ./sdk/extras --ignore-scripts --pack-destination <consumer>
# In <consumer>:
npm install --ignore-scripts ./agentscape3d-1.1.0.tgz ./agentscape3d-extras-0.1.0.tgz three@0.187.0
# Back at repository root:
node dev/verify-powered-displays.mjs <consumer>
```

The gate refuses dependencies symlinked to the repo or an existing example directory. The resulting external `powered-displays/dist/` is a static example you can serve locally; no Modal, sandbox, GPU service, live website or model is contacted.

PC2 acceptance: Core 1.1.0, Extras 0.1.0 from this checkout (not a claim of npm publication), Three 0.187.0; **3 physical consumer packages**. Node checked isolated controls, invalid values, strict state, stale controls, dependency-order removal, material restoration. Production Vite + Chromium 159.0.8154.6: sampled native canvas colors initially TV [171,87,56], weather board [40,121,104]. Switching only the TV changed its color to scene background [24,36,49]; the board stayed unchanged, also after reload. Then switching the board turned both locations to background. Zero page errors. This is a local UI acceptance, not a stream performance benchmark.
