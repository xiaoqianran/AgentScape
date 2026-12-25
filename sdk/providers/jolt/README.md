# agentscape3d-physics-jolt (unpublished preview)

Install this local tarball with a matching `agentscape3d-runtime` tarball.
Only this provider's native library is required, not the other providers.
Create a fresh provider per world; the world owns and disposes it.

```js
import { createHeadlessWorld } from 'agentscape3d-runtime';
import { createJoltPhysics } from 'agentscape3d-physics-jolt';

const world = createHeadlessWorld({ physicsFactory: createJoltPhysics });
try { await world.init(); world.simulation.step(); } finally { world.dispose(); }
```
