# Durable extension state

From the repository root, build the engine and run the disk round trip:

```sh
npm run libraries:build
node dev/build-sdk.mjs --engine
node examples/extension-state/reopen.mjs
```

The demo saves a labelled room, reopens it without the codec, saves again, then reopens with the codec installed. The middle host can preserve the payload but cannot read it as active extension state or overwrite it. The workflow uses no network service, browser, or GPU.

Host API (Engine, not Core): pass `extensionCodecs` to `AgentScape.open`, `.attach`, or `.openProject`. Read a detached copy with `scene.extensionState.get(id)`; write through the normal scene transaction with `await scene.extensionState.set(id, data, {required:false})`. The ID is a stable namespaced string, not a package URL. Install host codecs before opening a world; reopen with a new codec list to enable a previously absent extension. Reading an absent or unsupported version returns `undefined`.

- The existing scene envelope is `{version,required,state}`. Required but unavailable rejects import before replacing the active world. Newer unsupported optional records remain opaque and cannot be overwritten through an older codec.
- Each codec's `version` is a **data** version, independent of the npm version. Optionally supply `migrate:{1:old=>({label:old.title})}` on a version 2 codec. Each explicitly listed older version maps directly to the current schema, then passes through `parse`. Both functions must be pure, synchronous and deterministic; the current parser must accept its own output unchanged; throw on invalid input. No migration instructions or URLs in archives are executed.
- Persist **only durable public configuration**; build an explicit allowlist in `parse`. Do not supply live objects, API keys, session IDs, tokens, or verification results. Preservation of unknown optional JSON is not a secret scrubber. Reconnect or ask for credentials locally, and re-verify live observations after opening.
- No second dependency resolver: the application package lock pins code, the existing project-bundle `lock.engine/builtins/content` describes the saved bundle, and each extension record pins its data schema version. WorldStorage roots identify archived bytes, not execution authority or proof of runtime behavior.
