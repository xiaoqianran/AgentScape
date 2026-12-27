# SDK package boundaries (Phase 1)

Use an actual npm archive, not a workspace import, to answer three different questions:
**what is installed, what is imported at startup, and what is only loaded on demand**.
The last two are not installation savings. The historical Core, Engine and Studio entries stay compatible.

## Reproduce

1. Install the lockfile dependencies, then run `npm run libraries:build` and `node dev/build-sdk.mjs`. The generated project library cache is part of the distribution.
2. Run `npm run architecture:validate` and `npm run sdk:verify:boundaries`. The first rejects upwards imports in product code and in lightweight SDK source; the second scans **packed file paths**, including literal dynamic and transitive internal imports, rather than only inspecting dist/index.js.
3. Run `npm run sdk:audit:install -- --output=local-audit.json`. This packs each package, installs its tarball into its own empty temporary project with normal peers and scripts disabled, probes public module exports, measures real files in node_modules and deletes the private consumers. Optional: `--only=agentscape3d-engine`. Use `--registry-version=1.0.1` to audit that **already published** exact version rather than what a local build would publish. Nothing is uploaded.
4. To test the React dependency hypothesis without editing the repository, add `--trial-without-ui`. This repacks only a temporary Engine manifest minus React/ReactDOM/Zustand, then runs the same import probes and a Three.js semantic attach + host-injected Fiber bridge smoke. Full product behavior still has separate Core/Engine SDK, Studio and browser acceptance suites.

Packed sizes are gzip tarball bytes; unpacked sizes are file lengths before compression. Installed bytes count physical regular-file content in the consumer node_modules tree (including peer Three) rather than filesystem clusters, tarball cache, build-time tooling or source repo dependencies. Installation package counts include physically installed nested copies but not absent optional-platform lock entries. Times are a single wall-clock observation, not a latency guarantee.

## Interpret the graph

`initial` follows static ESM imports/re-exports; `reachable` adds literal dynamic imports. Scanning stops at third-party packages. `opaque` names packed sources with nonliteral imports. Workers invoked by URL, assets, program-generated specifiers, source strings and dependencies internal to external packages are not presumed reachable; the package-wide origin scan separately catches literal imports inside worker modules. CLI entries and Node/browser conditional entries are reported independently. Browser-condition Node probes verify package selection/export shape, **not** WebGL or DOM behavior.

The compatibility list in `dev/sdk-entry-baseline.json` records the actual public entry/condition names, install dependency set and exported names. Removed public exports or an additional install dependency require review; removing an unused dependency or adding an API does not itself fail. The browser entry may not reach Node builtins, MCP, sharp or rolldown. Core has zero ordinary dependencies, only the Three peer, no CLI and an existing compressed-size ceiling of 100,000 bytes. Pre-bundle source checks prevent dependency bundling from hiding a reverse import. Core's old inlined cleanup helper is allowed **only** from the original importer to that exact file; the helper cannot import a higher layer. Existing product module direction rules remain authoritative.

## Engine dependency decisions

| Dependencies (25 total) | Evidence / ownership |
| --- | --- |
| @modelcontextprotocol/client; @modelcontextprotocol/node; @modelcontextprotocol/server | Remote client and MCP transport; server SDKs enter via MCP launcher, not the browser root. |
| @babel/parser; es-module-lexer; sucrase; semver | Code project/page parsing, module rewriting and library version selection. Not Core concerns. |
| rolldown; quickjs-emscripten | Node compiler/bundler and isolated authoring worker. QuickJS is needed by a worker even when not found by following ESM edges from an entry. |
| @dimforge/rapier3d-compat; jolt-physics | Distinct physics providers; Jolt is referenced in its separately packed backend. Do not infer removal from the default browser graph. |
| @recast-navigation/core; @recast-navigation/generators | Recast backend and its tile worker. |
| @gltf-transform/core; @gltf-transform/extensions; @gltf-transform/functions | glTF reading, transformations, geometry/LOD preparation. Existing Engine exposes full asset functionality. |
| @sparkjsdev/spark; three-gsmesh; three-mesh-bvh | Splat visual loader and mesh spatial queries. Splat loading can be lazy; the mesh BVH is reachable at startup. |
| sharp | Headless GLTF image loading. Keep outside browser entry. |
| ajv; zod | Runtime skill/protocol and asset/scene schema validation; not all validation is build-time. |
| react; react-dom; zustand | No literal import anywhere in the packed Engine at the audited baseline. The Fiber bridge takes React and hooks **from its host**. Studio's own build uses React; its prebuilt website is separate. Do not change root Studio dependencies. |

Local candidate at a0efcae3, initial → all reachable internal JS files: Core 1 → 1; Engine browser 27 → 101, Engine Node 76 → 180; Node client 1 → 1; MCP 310 → 380; local runtime host 9 → 54. Browser initial has 9 external package roots including host Three; browser reachable has 16. Its one opaque importer forbids treating this as a universal absence proof. The large legacy Engine and Studio archives are a compatibility baseline, not a target for the separate lightweight runtime or extension packages.

## Measured release and reuse

Official registry 1.0.1, Windows x64, Node 24.24.0, npm 11.21.3: isolated Core installed 2 packages (Core + normal Three peer) totaling 21,087,030 bytes; the 9,807-byte Core tarball is not the install size. Engine installed 89 packages / 275,782,940 bytes from an 18,866,626-byte tarball. Repacking that exact Engine with only its three UI dependencies removed installed 85 packages / 267,339,727 bytes: **8,443,213 bytes (3.06%) and 4 installed packages saved**, not a rendering speedup. All eight tested Engine public entry/condition combinations loaded; semantic scene registration and the host-injected Fiber adapter passed with the three UI packages absent. Timings from differently warmed installs should not be compared. This is not a claim about user code that relied on undeclared transitive React imports; applications must declare their own React when using it.

For a new local package, build its artifacts first and use e.g. `npm run sdk:audit:install -- --folder=sdk/extras --output=extras.json`. Unknown packages are explicitly **inventory-only**, not implicitly certified. `--baseline=path.json` can pin reviewed entries, exports and direct dependencies using the same schema. The default measures normal installation, without optional peers. Optional-only entries are identified in `requiresOptionalPeers` instead of counted as a successful import; `--with-optional-peers` explicitly installs and probes those integrations and changes the measured footprint. The three compatibility packages remain the only default audit targets; no additional target is published.

On source baseline a0efcae3, the separately built and installed local packages measured:

| Package | Files in archive | Packed B | Unpacked B | Installed packages | Installed B |
| --- | ---: | ---: | ---: | ---: | ---: |
| Core | 9 | 13,984 | 82,259 | 2 | 21,113,569 |
| Engine before change | 682 | 18,935,064 | 47,041,185 | 89 | 276,009,725 |
| Studio | 463 | 52,862,917 | 84,273,699 | 1 | 84,275,757 |

The local Engine's temporary 22-dependency trial installed 85 packages / 267,566,512 bytes, preserved all eight public export sets, and passed the host-injection smoke. The actual edited Engine manifest (not a trial tarball) then installed 85 packages / 267,566,505 bytes; tiny byte differences between consumers are not significant. No root dependencies, versions or public entry paths changed. `createSeatPosture`, present on this development line but not in published 1.0.1, is included in the API compatibility check. The independent Studio package includes its own prebuilt UI; its CLI can serve the site with no Engine or React installation.

The published Studio 1.0.1 tarball (52,854,822 bytes, 465 files; 84,262,150 unpacked bytes in registry metadata) was separately fetched and matched the registry SHA-512 integrity. In its own offline consumer it installed one package / 84,264,198 bytes; both exported CLI functions loaded and the running server returned HTTP 200 for /studio/. On the locally trimmed build, the existing full `npm run sdk:verify` also passed: external Vite starter, Studio HTTP/asset serving, offline extras catalogue, code Worker and MCP, native Three identity/physics/detach, fresh-process restore, and multi-file JS/GLSL round-trip.

## Headless Recast convex hull dependency review (2026-12-27)

The reviewed Engine install set grows from 22 to 23 direct dependencies: pinned MIT `quickhull3d@3.1.2`. The Recast provider and the slim MCP package declare the same version; Core and Studio remain unchanged. Recast consumes vertex/index triangles, while registered convex-hull colliders provide a point cloud. Its provider must triangulate that cloud even in a Recast-only process without Rapier, Jolt or Three. The old Three ConvexGeometry would violate that boundary; replacing it with a box or maintaining another hull algorithm would change geometry or duplicate work. Quickhull's published bundle is loaded lazily only when a convex hull is encountered.

Measured on PC2 with real npm installation: the direct package occupies 176,358 regular-file bytes; its complete isolated npm closure is 17 packages / 401,214 bytes (23,085 bytes for the distributed JS bundle actually imported). The current installed Engine is 103 packages / 267,971,431 bytes, from a 25,635,189-byte tarball containing 722 files. The isolated hull closure is about 0.15% of that installation, not a controlled measurement of marginal Engine bytes. The packed graph has two literal origins (raw RecastNavigationBackend and its built chunk), with zero initial imports and only lazy reachable edges. The existing package budget review admits exactly this dependency; Core retains the 100,000-byte compressed ceiling, and browser/server and public-entry checks remain unchanged.

Verification: the actual three-package archive boundary check and isolated strict TypeScript consumer pass; Core is 11,077 packed bytes, Engine 25,635,189 and Studio 54,487,128. The Engine install audit resolves the public exports with no policy failures. The renderer-free convex navigation test runs real Rapier/Recast, restores a saved world, finds a route, and rejects any Three import. No packages were published during the audit.
