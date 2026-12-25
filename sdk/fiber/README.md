# AgentScape Fiber adapter (local preview)

Run `npm pack ./sdk/fiber` and install the tarball into an existing React Three Fiber project. Keep the host's React, Fiber, Three and Vite versions and render loop. The package does **not** install a second React, Three, Vite, or AgentScape Engine; Babel's parser is used for optional JSX/TSX source hints.

```js
// vite.config.js
import { agentScapeFiber } from 'agentscape3d-fiber/vite';
export default {plugins:[agentScapeFiber({projectRoots:['src']})]};
```

Relative `projectRoots` are resolved against Vite's configured application root; absolute paths are preserved.

In app code, import `subscribeNativeScenes` and `listNativeScenes` from `agentscape3d-fiber`. Candidates become visible on their first frame and are removed on unmount. The browser entry has no React/Node imports. Only client imports in opt-in source folders are intercepted, not Vite SSR or node_modules. Building the adapter does not create a scene. Use `candidate.sourceHints?.get(object)` for an optional source annotation on the component's direct Three root. Child meshes, roots with spread props or their own `onUpdate`, and non-opted-in files may be unannotated. Narrow `candidate.scene`, `camera`, and `renderer` to your host's types. The subscription reports newly discovered scenes, not removals; read `listNativeScenes()` or `candidate.isActive?.()` to check a live Canvas.

**Do not mix registries.** When an application also uses Engine's native discovery, set `discoveryModule:'agentscape3d-engine'` in the plugin options and import discovery from Engine throughout. Existing `agentscape3d-engine/fiber-vite` defaults to Engine as before. Use one Vite plugin, not both.

To run the full installed-consumer check, use `npm --prefix sdk/fiber run verify -- --browser`. This adds the pinned React, Fiber, Three and Vite versions **only to the test host**, renders a real Canvas in Chromium, verifies the mesh's source annotation, then unmounts it. Use `CHROMIUM_PATH` for an installed Chromium executable, or a Playwright-installed browser.
