# Dependency and extension architecture — integrated acceptance, 2026-12-24

Release baseline: `fed3e07f` (public 1.1.0). Tested product tree: `ba1cb5b5`; final gate/test revision: `934d40bb`. Existing three published package versions are unchanged; the new Runtime and Connect packages are local/private previews, not npm releases.

## Actual package boundaries

Fresh independent npm installs on PC2. Counts include the package itself; installed bytes are the sum of regular files under node_modules, not RAM or compressed download size. Optional peers were not installed for the default profile.

| Package | Direct dependencies | Installed packages | Installed bytes | Packed bytes |
|---|---:|---:|---:|---:|
| Core | 0 | 2 | 21,136,085 | 17,440 |
| Complete Engine | 22 | 85 | 267,611,031 | 18,948,779 |
| Studio | 0 | 1 | 84,283,284 | 52,865,716 |
| Headless Runtime | 2 | 4 | 30,502,964 | 232,074 |
| Connect | 1 | 14 | 15,458,413 | 14,977 |
| Extras | 0 | 2 | 21,269,927 | 55,532 |

The same-source Engine A/B test removed three unused direct UI dependencies (React, ReactDOM, Zustand); 89 installed packages fell to 85 and approximately 8.44 MB was saved without removing existing public entry points. Studio dependencies remain at their actual owner. Connect's separate install is approximately 94.4% smaller than the original full Engine install, not a replacement for the full engine.

## Implemented slices

- F01–F06: actual archive import closure (eager versus delayed), supported public exports, independent npm install and package size audits, and explicit source/asset ownership gates. Core stays below its 100 KB packed budget and has zero ordinary dependencies. The single shared lifecycle helper and own version metadata are bounded exceptions, not permission for general cross-layer imports.
- F07–F10/F12: backward-compatible opt-in plugin manifest, capability dependencies/discovery, pre-install rejection, rollback/cancellation, independent offline package/plugin consumer and disposal checks. Plugins execute as trusted host code; they are not a security sandbox.
- F11: host-supplied versioned state codecs through the existing envelope. Unknown optional state is preserved without activation; unknown required state or failed migration rejects before replacing the active world. Disk save, reopen without plugin, save again and reopen with the codec passed. Persist only public durable configuration, not sessions or proof receipts.
- Phase 3: local/private Connect package reuses exact existing client/CLI sources and protocol; authenticated real MCP create/inspect worked and cross-owner / missing revision requests were rejected. Headless Runtime shares the same WorldRuntimeKernel with the old full Engine. Default transform-backed world supports editing, history and fixed steps, but not rigid-body dynamics or real contacts. Optional Rapier and Jolt both dropped the same cup from 2 m to ground over 120 ticks (final y about -0.000045 m and -0.000014 m); Recast found a route. Required-codec failure preserved the previous complete snapshot and revision. Slim snapshot/restore is not the full project/archive or a precise solver checkpoint.
- Phase 4: optional Display/Workspace extras and isolated local Chromium browser source. A Three.js screen click changed a real local web page; the other read-only browser context stayed unchanged, the rendered screen changed, and page errors were zero. Disposal restored the host material. Public display preference can persist; active browser sessions/credentials are not saved. Modal adapter only uses an injected transport contract: no cloud deployment or GPU call, no claim of WebRTC/real-time video.

## Verified limits and remaining extraction

Complete Engine remains compatible and still includes MCP server, production compiler, Node image handling, optional renderers and default physics/navigation. The separate remote client and headless runtime prove a lightweight installation route; further independently installable compiler/React/GS/backend packages need separate compatibility gates. No claims of full migration to a new directory architecture, broad Three.js revision compatibility, or external cloud execution.

## Final combined acceptance

- 669 offline Vitest files: **3,513 passed, 4 skipped, 0 failed**. Intentionally excluded the two external live provider suites (generated-cup-runtime-e2e and dsh-live).
- Architecture, asset integrity, world viability, all three TypeScript configurations, production build, SDK package/consumer checks and package audits passed.
- 177 Python tests passed, 7 skipped; 17/17 real Chromium tests passed, including prior prototype viewport, native interactions, asset review and saved project recovery.
- Actual independent Core/plugin, Connect and Runtime npm tarball verification, disk extension-state example and local Chromium digital workspace all passed. The first architecture check correctly flagged three old ownership assumptions; the final revision constrains the new single factory and own metadata and adds negative tests, rather than disabling the rules.

Reproduction: see [package audit](sdk-package-boundaries.md), [Connect installation](remote-connect-install.md), [headless Runtime acceptance](../architecture/headless-runtime-acceptance.md), [extension state](../../examples/extension-state/README.md), and [Digital Workspace](../../examples/digital-workspace/README.md).
