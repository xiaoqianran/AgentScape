# Runtime validation
Test set: Astra city / forest / sakura-town, Sandbox World, Sketchbook.
All files are copies of tracked upstream builds, not AgentScape modifications. Sandbox World copied HTML uses relative asset paths to support the local test server. Source repositories unchanged.
Isolation: official Playwright 1.56.1 Noble Docker image, network none, no bind mounts or Docker socket, unprivileged uid 1000, no extra capabilities, limited memory/CPU/PIDs. Chromium uses software SwiftShader, not GPU. Chromium sandbox disabled inside isolated test container because host namespace restrictions prevent normal sandboxing.
Criteria: initial load, visible canvas, screenshot, page and console errors, missing resources. This is an initial rendering smoke test, not full gameplay/interaction acceptance.
The upstream-previews directory is original repository imagery, NOT fresh validation screenshots.

## Executed results
The isolated container exited successfully. Five 1280x720 screenshots and results.json were collected in reports/runtime-results. All screenshots were visually inspected.
- Astra city: visible detailed miniature street, warm neutral palette, long shadows, no console or resource failures.
- Astra forest: visible lake, cabin, dense mixed forest, mountain peaks, season/weather UI, no console or resource failures.
- Astra sakura-town: coherent pastel diorama, railway, green tram, power lines, tiled roofs, blossom trees, no console or resource failures. Strong visual direction for AgentScape.
- Sandbox World: visible coarse low-poly terrain and block character, HUD, water. Initial character appears above water; 7 FPS in CPU software rendering, not GPU benchmark. No console or resource failures. Do not copy character aesthetics.
- Sketchbook: visible world and welcome dialog; three external Google Fonts requests blocked by intended offline policy. No HTTP error responses. Gameplay not tested; requires dismissal and interaction tests.

Four initial-render candidates without console or resource failures; one with expected offline font warnings. No full physics, navigation or gameplay validation. Remaining nine repos have not been run; some require dependency installation, build, or assets.

## Online retest (2026-12-01)
Default changed to Docker bridge networking; browser request blocking now applies only when WORLD_QA_NETWORK=none. Sketchbook retest: zero console errors, zero failed requests, zero HTTP errors, visible 1280x720 canvas. Evidence: runtime-results-online/results.json and sketchbook.png. Previous offline evidence retained. Initial-render checks only.
