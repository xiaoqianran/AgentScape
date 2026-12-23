# Plain Three.js adoption fixture

`main.js` and `workbench.js` are ordinary Three.js source. The host owns its renderer, animation loop, camera, and resize. Neither file imports AgentScape, registers a prefab, exports `createProject`, nor contains any agent metadata. The separate acceptance test attaches at the public Engine SDK entrypoint.

From the repository root after installing dependencies:

```sh
npm exec vitest -- run tests/integration/plain-three-sdk-adoption.test.js
```

Acceptance, in order:

1. Scan the original parcel as a candidate, not an executable action. Mismatched UUID must reject without binding it.
2. Confirm the original parcel and the existing workbench top from the test driver. Require verified `PICKUP`, `CARRY` and `PLACE` receipts and a settled `ON` relation backed by `solver-contact+spatial-geometry`.
3. Keep the original scene children, mesh/material/geometry identity and parent references. Closing the overlay must not dispose the host renderer, and the host must keep rendering/resizing. Reattach without duplicate overlays or stale bindings.

The headless test uses real physics and a render-call spy, not WebGL pixels. For a browser check, run the same host with its default `WebGLRenderer` and RAF, mount `renderer.domElement` in the page, and validate canvas output before attachment, after placement and after closing. Test the Studio source-import path separately with the same source modules; manual public SDK attachment is not evidence of automatic Studio admission.
