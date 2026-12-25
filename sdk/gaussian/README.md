# AgentScape Gaussian visuals (local preview)

`npm pack ./sdk/gaussian` produces a standalone adapter; install that tarball and a compatible host `three`. It needs neither Core nor Engine, Studio, MCP, a solver or React. Use the existing full Engine if you also need its managed-world features. Both build from the same visual loader.

```js
import { loadGaussianSplatVisual } from 'agentscape3d-gaussian';
const visual = await loadGaussianSplatVisual({source:{url:'/scans/room.spz'}, renderer, signal});
scene.add(visual.object);
// Within the host's render loop (only LOD sources supply update):
visual.update?.(camera);
// On unload:
visual.object.removeFromParent();
visual.dispose();
```

Rendering requires a supported WebGPU backend. A plain SPZ can be decoded and its Three object built without a renderer; this does not demonstrate GPU rendering. No renderer or animation loop is created. The full loader retains paged and spatial LOD, abort support and device budgets. Spark decodes SPZ, GSMesh constructs the visual, and BVH participates in the shared geometry-disposal path. These libraries and the user's single Three.js instance are external to the archive.

TypeScript hosts should supply the matching `@types/three` used by their existing Three.js code. Run `npm --prefix sdk/gaussian run verify` to pack and install both rendering adapters into separate clean Node consumers, load real SPZ bytes and check disposal and Vite hooks.
