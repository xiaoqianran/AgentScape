# Three.js complete worlds research — 2026-12-01

Scope: independent source study for AgentScape. No changes to AgentScape.
Evidence: source-manifest.json contains full commits, root licenses and hashes, package declarations, tracked previews and prebuilt pages. logs/ contains clone results.
Status: static source inventory only; upstream screenshots are not fresh browser acceptance evidence. No external repository build scripts or npm lifecycle hooks have been executed. CNB had no Chromium or Playwright found; GPU rendering and runtime compatibility are not yet verified.

## Priorities
1. Astra (MIT): three complete standalone React/Vite worlds. Study city/src/world/{architecture,ground,street,vehicles,atmosphere}.ts, forest/src/world/{NatureWorld,terrain,foliage,optimize,wildlife}.ts, sakura-town/src/scene/{createTown,architecture,landscape,tram}.ts. Study PROMPTS.md and the existing dist pages. Strong reference for scene art direction.
2. Mirage (MIT): examples/hello-courtyard, garden-quest, agent-trial, neon-district, river-ford; shared packages and acceptance scripts. Strong reference for site plans, modular agent construction, fixed-step verification, navigation and scenario checks. Test compatibility rather than transplanting the engine.
3. threejs-worldgen (Apache-2.0): packages/biomes, city, fauna, grass, heightfield, particles, props, scatter, sky, trees, vehicles, water, weathering, worldgen. Common terrain interface. Reference for shared environment primitives.
4. Roamwright (MIT): examples/viaduct.html, animals.html, figure.html, house-kit.html, props-and-plants.html, ships.html, soundscape.html. Terrain-aware placement, repeatable seed and composition.
5. Claudeage (MIT root LICENSE, ISC package metadata discrepancy): src/actors, core, gameplay, render, world, audio, ui. Review ATTRIBUTIONS.md separately; do not presume third-party assets are covered by code license.
6. City Tour (MIT): terrain -> roads -> lots -> buildings -> mesh. Study generation separation and determinism.
7. Procedural Terrains (MIT): GPU height/normal/biome rendering, tile/infinite/planet modes. Study LOD; collision CPU/GPU consistency requires testing.
8. Sketchbook (MIT): archived; Three.js 0.113.0. Reference third-person control and physics only, avoid old runtime transplant.
9. Open World Builder (AGPL-3.0): src/engine, src/packs/core, src/packs/fantasy. Study content-pack concept; legal review before code reuse.
10. Aether-worlds, forest-scene, random-city, sandbox-world: no clear root code license observed. Study concepts only until authorization verified. AETHER is a scroll-driven graphics experience, not an explorable agent world.

## Proposed AgentScape architecture
WorldDefinition (seed, theme, zones, spawn points, navigation and assets) -> shared WorldRuntime -> environment components -> entity/physics/navigation -> acceptance.
Start with three curated worlds (sakura street, alpine lake cabin, robot research center). Third is a design proposal, not an imported completed scene. First validate existing runtime interfaces. Keep professional anime and robot character assets distinct from environmental generation. Do not add multiple engines.
Acceptance criteria: 3 fixed-camera screenshots per world, player walk and collision tests, agent spawn and route tests, no critical console errors, draw calls and FPS measured at fixed resolution on target hardware. Record render backend and distinguish software rendering from GPU performance. Check licenses and attributions per asset.

## Dreamfall recovery
Original shallow clone exceeded 90 seconds, leaving 432.59 MiB of temporary pack data (preserved under logs/). GitHub HEAD and metadata were reachable. Recovered via blobless shallow clone and source-only sparse checkout: commit bec6cda747d14ae757946f21f5bb76bc719f9c0d; MIT LICENSE; 652 materialized src files; git pack 2.54 MiB; checkout about 14 MiB. Large public assets and textures deliberately excluded. Runtime and build not yet verified. README identifies WebGPU/TSL, Rapier, Solid and Vite, shared physics, vehicles, weather and post-processing; prototype rather than drop-in engine.
