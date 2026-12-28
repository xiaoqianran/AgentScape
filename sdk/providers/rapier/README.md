# agentscape3d-physics-rapier

Install with `npm install agentscape3d-runtime@1.3.0 agentscape3d-physics-rapier@1.3.0`.
Only this provider's native library is required, not the other providers.
Create a fresh provider per world; the world owns and disposes it.

```js
import { createHeadlessWorld } from 'agentscape3d-runtime';
import { createRapierPhysics } from 'agentscape3d-physics-rapier';

const world = createHeadlessWorld({ physicsFactory: createRapierPhysics });
try { await world.init(); world.simulation.step(); } finally { world.dispose(); }
```
