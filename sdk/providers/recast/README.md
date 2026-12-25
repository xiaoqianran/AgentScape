# agentscape3d-navigation-recast (unpublished preview)

Install this local tarball with a matching `agentscape3d-runtime` tarball.
Only this provider's native library is required, not the other providers.
Create a fresh provider per world; the world owns and disposes it.

```js
import { createHeadlessWorld } from 'agentscape3d-runtime';
import { createRecastNavigation } from 'agentscape3d-navigation-recast';

const world = createHeadlessWorld({ navigationBackendFactory: createRecastNavigation });
try { await world.init(); world.simulation.step(); } finally { world.dispose(); }
```
