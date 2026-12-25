# Agent Host adapter architecture — integrated acceptance (2026-12-25)

Base: `30153fe951e7e1c378a46568b71e121f6f2d54f3`. Integrated functional candidate: `c3b062799f9359c3e3cf7c3e44bb1d5b377b9c46`. Two GPT-6.2 Astra implementation streams and one independent GPT-6.2 Sol consumer; no paid model or cloud calls.

- Trusted developers register adapters explicitly at Host startup. The registry supplies the Studio catalog and preserves the existing Pi/DSH/Legacy entry behavior. Pi and DSH are lazy-loaded only when selected; the general MCP path uses the existing official `@modelcontextprotocol/client`, not `@earendil-works/pi-mcp`. The private monorepo install still includes built-in package dependencies; the public Core/Engine package contracts and version numbers were not changed.
- A fresh Node process explicitly blocking Pi/DSH package imports starts the actual local stack and observes the world through restricted MCP. Registration is trusted process code, not a mechanism for a browser or an untrusted model to load executable modules. Adapter receives a bounded prompt, existing scoped tools and an AbortSignal, not Host configuration or credentials. Host records actual tool receipts, expires retained handles, refuses overlapping calls, drains dispatched work, and independently verifies final world state. Cancellation is cooperative; committed writes are not automatically rolled back.
- Studio dynamically discovers a third adapter; removal disables the selected framework, no silent fallback to Legacy. The actual external deterministic adapter operated a physical cabinet, navigated back, and completed only after independent Host and owner MCP verification. An earlier genuine door operation without retreat correctly failed world validity (bounding volume overlap), and a forged completion without verification was incomplete. This is a custom framework plug-in proof, **not** named SDK certification. [Independent executable evidence](./agent-adapter-independent-2026-12-25.md).

## Final local acceptance

- 686/686 Vitest files; **3,625 passed, 4 skipped, 0 failed**, 163.78 s. Paid generated-cup and external DSH live excluded.
- Architecture, asset validation, world viability, all three TypeScript gates, production build, SDK build and boundary checks exit 0.
- Final production Chromium: both `agent-adapter-consumer.spec.js` and `studio-agent-adapters.spec.js`, **2/2 passed** (35.1 s; one worker). Both direct Studio selection and real restricted MCP were exercised; mocked wire test is separately distinguished in the independent evidence.
- Previous Home 30-case reference benchmark repeated: **30/30 matched, 20 solvable completed, 10 negatives no false success**. No model call or model success rate.
- No new dependencies or public package version bumps. Existing runtime, actor world and Home APIs unchanged.
