# AgentScape v1.1 developer workflow acceptance — 2026-12-24

Baseline: `ea2f46d2`. Product/independent-home test tree: `8c524f9d8f53a5ff6cd91db0f8be024cf3b42cc4` (`7971e0eb`). Final offline test revision: `ca81ceff` (only generated documentation and expanded compatibility tests after the product tree).

| Requirement | Delivered and validated | Boundary |
|---|---|---|
| A01 native Three.js lifecycle | Core membership sampled after synchronous readers; real host animation, clone, reparent, detach and independent package installation | Explicit registration and host ownership; new root requires new binding, changed collider geometry requires rebuild |
| A02/A03 reusable capabilities, doors, sliders, switches, containers | Boolean controls compile to existing guarded machine transitions; real cabinet joints and carry/contact checks; rejected duplicate registrations have no host side effect | Logical locks are not physical locks; no arbitrary liquid or capacity simulation |
| A04 GLB binding | Real cabinet duplicate pivot/mesh suggestions collapse to one; whole meshes are not falsely split; manual part binding moved 0.25 m in Rapier | Suggestions require review and physical verification; no general automatic segmentation |
| A05 cross-entry consistency | Role-aware discovery and expected revisions on SDK/CLI/MCP/Python; real HTTP cabinet operation, replay and owner isolation | Accepted tasks are not terminal verified actions |
| A06 custom action discovery | Existing registerAction/inspect/invoke tested for availability, schema, guard, verification and deregistration | Host code remains responsible for declared effects |
| A07 persistence | Preserve omitted vs legacy/null project state, automatic machine/timer restore; real browser reopen; byte-identical receiver catalog GLB retains trusted identity, changed bytes do not | Native overlay needs compatible reconstructed host; arbitrary closures/ongoing jobs and seat leases are not persisted |
| A08 independent home | Fresh npm tarball consumer, four connected areas, actor-view search, verified cabinet, cup/desk contact, light and rig-based seat; three layouts and saved-state reload passed | Scripted mission, not a live LLM; seat is kinematic, not load-bearing physics; bedroom is illustrative |

## Combined local acceptance

- Offline Vitest: **3,485 passed, 4 skipped, 0 failed**, 662 files. Two external-provider suites (generated-cup-runtime-e2e and dsh-live) intentionally excluded; no paid inference.
- Python suite: 177 passed, 7 skipped; separate A05 targeted 54/54 includes seven real HTTP MCP E2E tests.
- Six real Chromium specifications: 17/17, including original prototype viewport, native overlay, articulation/carry, asset import and Studio code project.
- Architecture, asset validation, world viability, TypeScript (three configurations), production build, SDK package boundaries and independent npm installation: all exit 0.
- Interactive Home independent package: npm installed 99 dependencies; production build and real Chromium three layouts completed in about 103 s. Kitchen/living paths preserve solver-contact + spatial-geometry desk evidence and lamp off after fresh runtime reopening and page refresh; door coordinate was -1.349999987 rad. Missing cup reports not-found and does not publish a save. No page errors.

The first combined run found stale generated operation documentation and an obsolete assumption that absent project state equals null. Both were corrected; the original complete state-machine visual/timer acceptance was expanded to test both absent and legacy null explicitly, not removed.

Run the home acceptance following [the standalone example instructions](../../examples/interactive-home/README.md). This is development acceptance, not an npm publication or a benchmark of autonomous model performance.
