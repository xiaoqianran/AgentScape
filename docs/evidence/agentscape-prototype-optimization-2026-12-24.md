# AgentScape prototype optimization — 2026-12-24

Baseline: `c664d415969131b718e23ce70a329688e58c92a6`.

## Scope

Keep the historical `/?prototype=1` entry, original pages, example scene, editing and navigation behavior. Do not retire the prototype, delete tests, compress lines or move functionality outside the counting scope. The default product workspace and Studio remain separate.

## Changes

- Share scene/design editor panels and page UI styles while retaining page-specific sizing, colors and responsive overrides.
- Consolidate file-list filtering and modal ownership; validate hash routes against the explicit supported set, handle browser history, trap focus and restore it on close.
- Lazily initialize the actual Three.js renderer; pause the animation loop when the scene or mobile canvas is hidden, keep camera/canvas on return, isolate unsupported WebGL with a preview status, and fix shared-material selection highlighting. Reuse the existing renderer cleanup and pixel-ratio utilities.
- Repair the documented standalone Vite development/preview hooks and HTML entry resolution. Preserve the root multi-entry build.

## Auditable source footprint

Use `node dev/source-footprint.mjs <revision>` on the Git revisions; tests and generated files are excluded as before.

| Scope | Before | After | Change |
| --- | ---: | ---: | ---: |
| apps/spline-home product source | 8,983 | 8,768 | -215 (-2.39%) |
| All tracked product source | 115,917 | 115,702 | -215 (-0.19%) |

No claim of halving the repository, changing rendering FPS, or reducing transfer time. The isolated page-style refactor alone saw raw production CSS 76.75 → 73.33 kB; compressed CSS 13.04 → 13.00 kB and compressed JS 118.54 → 118.91 kB. This is not an integrated download benchmark.

## Verification

- Independent before/after Chromium comparison: six pages (home, academy, templates, community, generate, arena) at 1366×900 and 390×900, 12 page/viewport groups, 8,644 DOM elements across groups; the measured computed-style properties and element geometry matched. This is not a pixel-image comparison.
- All five domain agents used independent worktrees. Verified native Three scene selection, nine objects, resource cleanup, lazy WebGL initialization, zero render draw-count change while hidden, same canvas on return, mobile pause/resume, and no uncaught page error with WebGL disabled.
- Independent standalone Vite dev/build/preview and root preview verified real entrypoints; no external generation service or paid GPU was used.
- Integrated normal repository configuration: architecture validation, three TypeScript checks, root production builds passed. Vitest 2/2 focused contract/Three tests passed. Chromium 31/31 passed in one integrated run (home interactions, product workspace, editor, overlay, viewport, responsive shell, startup recovery), followed by 2/2 catalog/Arena tests on the same product tree. Total focused Chromium: 33/33 across two runs.
- Added durable regressions for standalone build, actual Three scene, overlay route/focus, desktop/mobile editing and five-page catalog/Arena interactions. Full CI remains the merge gate.
